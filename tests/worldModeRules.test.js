import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canManual,
  parseWorldModes,
  resolveWorldMode,
  worldCapabilities
} from '../scripts/worldModeRules.js';

const ACTIONS = ['night', 'day', 'mob', 'animal', 'debug'];
const INDEPENDENT_PATHS = {
  naturalDayNight: true,
  bedSleep: true,
  castle: true,
  spawnerBlocks: true,
  naturalMobs: true,
  naturalAnimals: true
};

test('world mode parsing handles absent and valid environment configuration', () => {
  assert.deepEqual(parseWorldModes(), new Map());
  assert.deepEqual(parseWorldModes('{}'), new Map());

  const modes = parseWorldModes(JSON.stringify({
    room: 'survival',
    old: 'freeplay'
  }));
  assert.ok(modes instanceof Map);
  assert.deepEqual(modes, new Map([
    ['room', 'survival'],
    ['old', 'freeplay']
  ]));
});

test('world mode parsing rejects malformed and unsupported configuration', () => {
  const invalid = [
    '',
    '{',
    'null',
    '[]',
    '"survival"',
    '1',
    '{"": "survival"}',
    '{" ": "freeplay"}',
    '{"room": "creative"}',
    '{"room": null}',
    '{"room": 1}'
  ];

  for (const raw of invalid) {
    assert.throws(() => parseWorldModes(raw), Error, raw);
  }
  assert.throws(() => parseWorldModes(null), TypeError);
  assert.throws(() => parseWorldModes({ room: 'survival' }), TypeError);
});

test('world mode resolution applies override, stored mode, then room defaults', () => {
  assert.equal(resolveWorldMode({ exists: false }), 'survival');
  assert.equal(resolveWorldMode({ exists: true }), 'freeplay');
  assert.equal(resolveWorldMode({ exists: true, stored: 'survival' }), 'survival');
  assert.equal(resolveWorldMode({ exists: false, stored: 'freeplay' }), 'freeplay');

  assert.equal(resolveWorldMode({
    exists: true,
    stored: 'freeplay',
    override: 'survival'
  }), 'survival');
  assert.equal(resolveWorldMode({
    exists: false,
    stored: 'survival',
    override: 'freeplay'
  }), 'freeplay');
  assert.equal(resolveWorldMode({
    exists: true,
    stored: 'damaged',
    override: 'freeplay'
  }), 'freeplay');
});

test('world mode resolution rejects unknown modes and malformed states', () => {
  const invalid = [
    { exists: true, stored: 'creative' },
    { stored: '' },
    { override: 'survival-room' },
    { override: null },
    { exists: 'yes' }
  ];
  for (const configuration of invalid) {
    assert.throws(() => resolveWorldMode(configuration), TypeError);
  }
  assert.throws(() => resolveWorldMode(null), TypeError);
  assert.throws(() => resolveWorldMode([]), TypeError);
});

test('world capabilities separate manual actions from independent world paths', () => {
  assert.deepEqual(worldCapabilities('freeplay'), {
    manual: true,
    night: true,
    day: true,
    mob: true,
    animal: true,
    debug: true,
    ...INDEPENDENT_PATHS
  });
  assert.deepEqual(worldCapabilities('survival'), {
    manual: false,
    night: false,
    day: false,
    mob: false,
    animal: false,
    debug: false,
    ...INDEPENDENT_PATHS
  });

  for (const mode of ['freeplay', 'survival']) {
    const capabilities = worldCapabilities(mode);
    assert.ok(Object.isFrozen(capabilities));
    for (const field of Object.keys(INDEPENDENT_PATHS)) {
      assert.equal(capabilities[field], true);
    }
  }
  assert.throws(() => worldCapabilities('unknown'), TypeError);
  assert.throws(() => worldCapabilities(undefined), TypeError);
});

test('solo play and confirmed free play keep every manual action', () => {
  for (const action of ACTIONS) {
    assert.equal(canManual({ mode: 'survival', solo: true }, action), true);
    assert.equal(canManual({ mode: undefined, solo: true }, action), true);
    assert.equal(canManual({
      mode: 'freeplay',
      ready: true,
      isHost: false
    }, action), true);
  }
});

test('shared rooms fail closed before confirmation and in survival play', () => {
  for (const action of ACTIONS) {
    assert.equal(canManual({ mode: 'freeplay' }, action), false);
    assert.equal(canManual({ mode: 'freeplay', ready: false }, action), false);

    for (const isHost of [false, true]) {
      assert.equal(canManual({
        mode: 'survival',
        ready: true,
        isHost
      }, action), false);
      assert.equal(canManual({
        mode: 'survival',
        ready: false,
        isHost
      }, action), false);
    }
  }
});

test('unknown shared states fail closed', () => {
  for (const mode of [undefined, null, '', 'unknown']) {
    assert.equal(canManual({
      mode,
      ready: true,
      isHost: true
    }, 'debug'), false);
  }
});

test('manual action names are a closed set', () => {
  for (const action of ['bed', 'sleep', 'natural-day', '', undefined]) {
    assert.throws(() => canManual({
      mode: 'freeplay',
      ready: true
    }, action), TypeError);
  }
});

test('normal sleep and natural events stay outside manual action gating', () => {
  for (const mode of ['freeplay', 'survival']) {
    const capabilities = worldCapabilities(mode);
    assert.equal(capabilities.naturalDayNight, true);
    assert.equal(capabilities.bedSleep, true);
    assert.equal(capabilities.castle, true);
    assert.equal(capabilities.spawnerBlocks, true);
    assert.equal(capabilities.naturalMobs, true);
    assert.equal(capabilities.naturalAnimals, true);
  }
});
