import assert from 'node:assert/strict';
import test from 'node:test';
import { contribution, creditReason, escortHint } from '../scripts/questProgress.js';

const player = { x: 0, y: 10, z: 0 };
const fish = overrides => ({
  flag: { x: 9, y: 10, z: 0 },
  joined: true,
  wait: false,
  warn: false,
  wave: 2,
  ...overrides
});

test('escort hints stay empty unless valid private escort state says the player joined', () => {
  const valid = fish({});
  assert.equal(escortHint(player, 0, valid).startsWith('伏击 2'), true);
  assert.equal(escortHint(player, 0, fish({ joined: false })), '');
  assert.equal(escortHint(player, 0, fish({ joined: 1 })), '');

  assert.equal(escortHint(null, 0, valid), '');
  assert.equal(escortHint({ x: 0, y: NaN, z: 0 }, 0, valid), '');
  assert.equal(escortHint(player, NaN, valid), '');
  assert.equal(escortHint(player, 0, fish({ flag: { x: 9, y: 10 } })), '');
  assert.equal(escortHint(player, 0, fish({ wave: NaN })), '');
  assert.equal(escortHint(player, 0, fish({ wave: -1 })), '');
  assert.equal(escortHint(player, 0, fish({ wave: 1.5 })), '');
  assert.equal(escortHint(player, 0, null), '');
});

test('escort hints use exact three-dimensional distance for the eight-block boundary', () => {
  assert.equal(
    escortHint(player, 0, fish({ flag: { x: 8, y: 10, z: 0 } })),
    '伏击 2'
  );
  assert.equal(
    escortHint(player, 0, fish({ flag: { x: 7.7, y: 10, z: 0 } })),
    '伏击 2'
  );
  assert.match(
    escortHint(player, 0, fish({ flag: { x: 7.7, y: 13, z: 0 } })),
    /伏击 2 · .+ 9 格 · 高 3 格/
  );
  assert.match(
    escortHint(player, 0, fish({ flag: { x: 8.01, y: 10, z: 0 } })),
    / 9 格/
  );
});

test('escort hints use the existing guide, ceiling distance, and only add height above two', () => {
  assert.match(
    escortHint(player, 0, fish({ flag: { x: 9, y: 10, z: 0 } })),
    /^伏击 2 · (向左转|向右转|东) · 9 格$/
  );
  assert.match(
    escortHint(player, 0, fish({ flag: { x: 0, y: 12, z: -8 } })),
    /^伏击 2 · 北 · 9 格$/
  );
  assert.equal(
    escortHint(player, 0, fish({ flag: { x: 0, y: 12.01, z: -8 } })),
    '伏击 2 · 北 · 9 格 · 高 3 格'
  );
});

test('escort warnings and waiting take priority and never expose other people', () => {
  assert.equal(escortHint(player, 0, fish({ warn: true, flag: { x: 8, y: 10, z: 0 } })), '清障');
  assert.equal(escortHint(player, 0, fish({ wait: true, flag: { x: 8, y: 10, z: 0 } })), '靠近');
  assert.equal(
    escortHint(player, 0, fish({ warn: true, wait: true, flag: { x: 0, y: 10, z: 9 } })),
    '清障 · 向右转 · 9 格'
  );

  const withOtherPeople = fish({
    warn: true,
    flag: { x: 0, y: 10, z: 9 },
    names: ['队友甲', '队友乙'],
    members: [{ name: '秘密队友', x: 100, y: 100, z: 100 }]
  });
  const hint = escortHint(player, 0, withOtherPeople);
  assert.equal(hint, '清障 · 向右转 · 9 格');
  assert.doesNotMatch(hint, /队友|秘密|甲|乙/);
});

test('siege contribution applies exact time, kill, and assist boundaries', () => {
  assert.deepEqual(
    contribution('siege', { seconds: 3, kills: 0, assists: 0 }),
    { met: false, label: '守旗 3/5 秒', hint: '' }
  );
  assert.deepEqual(
    contribution('siege', { seconds: 4.99, kills: 0, assists: 0 }),
    { met: false, label: '守旗 4.99/5 秒', hint: '' }
  );
  assert.deepEqual(
    contribution('siege', { seconds: 5, kills: 0, assists: 0 }),
    { met: true, label: '守旗 5/5 秒', hint: '天亮在场' }
  );
  assert.equal(
    contribution('siege', { seconds: 4.99, kills: 1, assists: 0 }).met,
    true
  );
  assert.equal(
    contribution('siege', { seconds: 0, kills: 0, assists: 1 }).met,
    true
  );
  assert.equal(
    contribution('siege', { seconds: 0, kills: 0, assists: 0.5 }).met,
    true
  );
  assert.equal(
    contribution('siege', { seconds: 0, kills: 0, assists: -1 }).met,
    false
  );
});

test('escort contribution applies exact time and kill boundaries and caps progress', () => {
  assert.deepEqual(
    contribution('escort', { seconds: 0, kills: 0, assists: 99 }),
    { met: false, label: '陪伴 0/5 秒', hint: '' }
  );
  assert.deepEqual(
    contribution('escort', { seconds: 4.99, kills: 0, assists: 0 }),
    { met: false, label: '陪伴 4.99/5 秒', hint: '' }
  );
  assert.deepEqual(
    contribution('escort', { seconds: 5, kills: 0, assists: 0 }),
    { met: true, label: '陪伴 5/5 秒', hint: '陪肥鱼到终点' }
  );
  assert.deepEqual(
    contribution('escort', { seconds: 12.345, kills: 0, assists: 0 }),
    { met: true, label: '陪伴 5/5 秒', hint: '陪肥鱼到终点' }
  );
  assert.equal(
    contribution('escort', { seconds: 0, kills: 1, assists: 0 }).met,
    true
  );
  assert.equal(
    contribution('escort', { seconds: 0, kills: 0, assists: 1 }).met,
    false
  );
});

test('contribution stays pure and tolerates invalid values without throwing', () => {
  const stats = { seconds: 4.99, kills: 0, assists: 0 };
  const before = structuredClone(stats);
  contribution('siege', stats);
  assert.deepEqual(stats, before);

  assert.equal(contribution('siege', { seconds: NaN, kills: -1, assists: NaN }).met, false);
  assert.equal(contribution('siege', undefined).label, '守旗 0/5 秒');
  assert.deepEqual(contribution('other', stats), { met: false, label: '', hint: '' });
});

test('credit reasons distinguish finish presence from missed contribution', () => {
  const contributed = { seconds: 5, kills: 0, assists: 0 };
  assert.equal(creditReason('siege', contributed, true), '');
  assert.match(creditReason('siege', contributed, false), /天亮.*城堡/);
  assert.match(
    creditReason('siege', { seconds: 4.99, kills: 0, assists: 0 }, true),
    /守旗不足 5 秒.*击杀或助攻/
  );
  assert.match(creditReason('escort', contributed, false), /肥鱼 8 格内/);
  assert.match(
    creditReason('escort', { seconds: 4.99, kills: 0, assists: 0 }, true),
    /陪伴不足 5 秒.*伏击怪/
  );
});

test('credit reasons qualify by kill or assist only when the player is present', () => {
  assert.equal(
    creditReason('siege', { seconds: 0, kills: 1, assists: 0 }, true),
    ''
  );
  assert.equal(
    creditReason('siege', { seconds: 0, kills: 0, assists: 1 }, true),
    ''
  );
  assert.equal(
    creditReason('escort', { seconds: 0, kills: 1, assists: 0 }, true),
    ''
  );
  assert.match(
    creditReason('escort', { seconds: 0, kills: 0, assists: 0 }, false),
    /8 格内/
  );
});

test('legacy and incomplete reports never explain missing credit from absent counters', () => {
  const legacyReports = [
    undefined,
    null,
    {},
    { guardSec: 0 },
    { kills: 0, assists: 0, guardSec: 0 },
    { seconds: 0, kills: 0 },
    { seconds: 0, assists: 0 },
    { seconds: NaN, kills: 0, assists: 0 }
  ];

  for (const stats of legacyReports) {
    assert.equal(creditReason('siege', stats, true), '');
    assert.equal(creditReason('siege', stats, false), '');
  }
  assert.match(creditReason('escort', { seconds: 0, kills: 0 }, true), /陪伴不足/);
  assert.equal(creditReason('escort', { kills: 0 }, true), '');
  assert.equal(creditReason('escort', { seconds: 0, kills: NaN }, false), '');
  assert.equal(creditReason('other', { seconds: 0, kills: 0, assists: 0 }, false), '');
});
