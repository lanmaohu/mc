import test from 'node:test';
import assert from 'node:assert/strict';

import { armorAppearance } from '../scripts/armorAppearance.js';
import {
  ARMOR_SLOTS,
  DIAMOND_ARMOR,
  IRON_ARMOR
} from '../scripts/armorRules.js';

const EMPTY_APPEARANCE = {
  head: null,
  chest: null,
  legs: null,
  feet: null
};

function armorKey(slot, material) {
  const definitions = material === 'iron' ? IRON_ARMOR : DIAMOND_ARMOR;
  return definitions.find((item) => item.slot === slot).key;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

test('A1 maps each of the 81 worn-armor combinations', () => {
  const choices = ARMOR_SLOTS.map((slot) => [
    { key: null, material: null },
    { key: armorKey(slot, 'iron'), material: 'iron' },
    { key: armorKey(slot, 'diamond'), material: 'diamond' }
  ]);
  let combinations = 0;

  for (const head of choices[0]) {
    for (const chest of choices[1]) {
      for (const legs of choices[2]) {
        for (const feet of choices[3]) {
          const selected = [head, chest, legs, feet];
          const raw = Object.fromEntries(
            ARMOR_SLOTS.map((slot, index) => [slot, selected[index].key])
          );
          const expected = Object.fromEntries(
            ARMOR_SLOTS.map((slot, index) => [
              slot,
              selected[index].material
            ])
          );
          const appearance = armorAppearance(raw);

          assert.deepEqual(appearance, expected);
          assert.deepEqual(Object.keys(appearance), ARMOR_SLOTS);
          combinations += 1;
        }
      }
    }
  }

  assert.equal(combinations, 81);
});

test('A1 maps mixed iron and diamond armor while ignoring inventory and held items', () => {
  const raw = {
    head: 'ironHelmet',
    chest: 'diamondChestplate',
    legs: 'ironLeggings',
    feet: 'diamondBoots',
    inventory: { diamondHelmet: 1, ironBoots: 8 },
    held: 'diamondHelmet'
  };

  assert.deepEqual(armorAppearance(raw), {
    head: 'iron',
    chest: 'diamond',
    legs: 'iron',
    feet: 'diamond'
  });
});

test('A6 treats missing, unknown, malformed, and wrong-slot armor as empty', () => {
  const cases = [
    {},
    undefined,
    null,
    [],
    'ironHelmet',
    42,
    true,
    { head: 'ironHelmet' },
    {
      head: { key: 'ironHelmet' },
      chest: ['diamondChestplate'],
      legs: 'goldLeggings',
      feet: 4
    },
    {
      head: 'diamondChestplate',
      chest: 'ironHelmet',
      legs: 'diamondBoots',
      feet: 'ironLeggings'
    }
  ];

  for (const raw of cases.slice(0, 7)) {
    assert.deepEqual(armorAppearance(raw), EMPTY_APPEARANCE);
  }

  assert.deepEqual(armorAppearance(cases[7]), {
    head: 'iron',
    chest: null,
    legs: null,
    feet: null
  });
  assert.deepEqual(armorAppearance(cases[8]), EMPTY_APPEARANCE);
  assert.deepEqual(armorAppearance(cases[9]), EMPTY_APPEARANCE);
});

test('A6 does not mutate input and returns an independent result', () => {
  const raw = deepFreeze({
    head: 'ironHelmet',
    chest: 'diamondChestplate',
    legs: null,
    feet: 'diamondBoots',
    inventory: { ironHelmet: 2 },
    held: 'ironChestplate'
  });
  const snapshot = JSON.stringify(raw);
  const first = armorAppearance(raw);
  const second = armorAppearance(raw);

  first.head = 'diamond';

  assert.notEqual(first, second);
  assert.equal(second.head, 'iron');
  assert.equal(JSON.stringify(raw), snapshot);
});
