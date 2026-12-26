import assert from 'node:assert/strict';
import test from 'node:test';
import {
  placementError,
  unlocks
} from '../scripts/keepsakeRules.js';

test('unlocks are deterministic and repeated completion grants no new values', () => {
  assert.deepEqual(unlocks({ won: false, escorted: false }), {
    cup: false,
    flag: false,
    title: false
  });
  assert.deepEqual(unlocks({ won: true, escorted: false }), {
    cup: true,
    flag: false,
    title: false
  });
  assert.deepEqual(unlocks({ won: false, escorted: true }), {
    cup: false,
    flag: true,
    title: false
  });

  const record = { won: true, escorted: true };
  const first = unlocks(record);
  const repeated = unlocks(record);
  assert.deepEqual(first, { cup: true, flag: true, title: true });
  assert.deepEqual(repeated, first);
  assert.notStrictEqual(repeated, first);
  assert.deepEqual(record, { won: true, escorted: true });
});

test('placement accepts only a reachable, supported, unoccupied safe slot', () => {
  const valid = {
    unlocked: true,
    placed: false,
    occupied: false,
    supported: true,
    protectedArea: false,
    reachable: true
  };
  assert.equal(placementError(valid), '');
});

test('placement explains locked, duplicate, and invalid positions', () => {
  const valid = {
    unlocked: true,
    placed: false,
    occupied: false,
    supported: true,
    protectedArea: false,
    reachable: true
  };

  assert.match(placementError({ ...valid, unlocked: false }), /尚未解锁/);
  assert.match(placementError({ ...valid, placed: true }), /已经陈列/);
  assert.match(placementError({ ...valid, occupied: true }), /建筑占用/);
  assert.match(placementError({ ...valid, supported: false }), /支撑/);
  assert.match(placementError({ ...valid, protectedArea: true }), /保护区/);
  assert.match(placementError({ ...valid, reachable: false }), /可到达/);
});
