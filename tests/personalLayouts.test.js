import assert from 'node:assert/strict';
import test from 'node:test';
import {
  layoutPreview,
  readLayouts,
  saveLayout,
} from '../scripts/personalLayouts.js';

test('readLayouts returns only saved build, combat, and explore arrays in canonical hotbar form', () => {
  const inherited = Object.create({ explore: ['snow'] });
  inherited.build = ['grass', null, 'grass', 'iron', 'leaves', 'snow', 7];
  inherited.combat = Array(8).fill(null);
  inherited.other = ['torch'];
  const snapshot = structuredClone({
    build: inherited.build,
    combat: inherited.combat,
    other: inherited.other,
  });

  const layouts = readLayouts(inherited);

  assert.deepEqual(layouts, {
    build: ['grass', null, null, null, 'leaves', 'snow', null, null],
    combat: Array(8).fill(null),
  });
  assert.deepEqual(Object.keys(layouts), ['build', 'combat']);
  assert.equal(Object.getPrototypeOf(layouts), Object.prototype);
  assert.notEqual(layouts.build, inherited.build);
  assert.deepEqual({
    build: inherited.build,
    combat: inherited.combat,
    other: inherited.other,
  }, snapshot);
  assert.deepEqual(readLayouts({ build: 'old-format', explore: { slots: [] } }), {});
  assert.deepEqual(readLayouts(null), {});
  assert.deepEqual(readLayouts([]), {});
});

test('saveLayout validates input, requires confirmation for saved layouts, and returns a new object', () => {
  const raw = {
    build: ['grass', null, 'grass'],
    combat: Array(8).fill(null),
    other: ['torch'],
  };
  const snapshot = structuredClone(raw);

  assert.deepEqual(saveLayout(raw, 'explore', ['torch']), {
    layouts: {
      build: ['grass', null, null, null, null, null, null, null],
      combat: Array(8).fill(null),
      explore: ['torch', null, null, null, null, null, null, null],
    },
  });
  assert.deepEqual(saveLayout(raw, 'build', Array(8).fill(null)), { error: 'confirm_layout' });
  assert.deepEqual(saveLayout(raw, 'build', ['snow'], true), {
    layouts: {
      build: ['snow', null, null, null, null, null, null, null],
      combat: Array(8).fill(null),
    },
  });
  assert.deepEqual(saveLayout(raw, 'other', []), { error: 'layout_invalid' });
  assert.deepEqual(saveLayout(raw, 'build', 'not-an-array', true), { error: 'layout_invalid' });
  assert.deepEqual(raw, snapshot);
});

test('layoutPreview keeps empty and out-of-stock slots while normalizing stock counts', () => {
  const slots = ['grass', null, 'grass', 'torch', 10, 'snow', 'door', 'tnt'];
  const inventory = {
    grass: 0,
    torch: 3,
    snow: -5,
    door: NaN,
    tnt: '4',
  };
  const snapshot = structuredClone({ slots, inventory });

  assert.deepEqual(layoutPreview(slots, inventory), [
    { item: 'grass', count: 0 },
    { item: null, count: 0 },
    { item: null, count: 0 },
    { item: 'torch', count: 3 },
    { item: null, count: 0 },
    { item: 'snow', count: 0 },
    { item: 'door', count: 0 },
    { item: 'tnt', count: 0 },
  ]);
  assert.deepEqual(layoutPreview(['ladder'], null), [
    { item: 'ladder', count: 0 },
    { item: null, count: 0 },
    { item: null, count: 0 },
    { item: null, count: 0 },
    { item: null, count: 0 },
    { item: null, count: 0 },
    { item: null, count: 0 },
    { item: null, count: 0 },
  ]);
  assert.deepEqual({ slots, inventory }, snapshot);
});
