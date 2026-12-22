import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IRON_ARMOR, DIAMOND_ARMOR, ARMOR_ITEMS,
  ARMOR_ITEM_KEYS,
  ARMOR_SLOTS,
  armorDamage,
  armorReduction,
  getArmorChange,
  normalizeArmor
} from '../scripts/armorRules.js';

const EMPTY_ARMOR = {
  head: null,
  chest: null,
  legs: null,
  feet: null
};

const FULL_ARMOR = {
  head: 'ironHelmet',
  chest: 'ironChestplate',
  legs: 'ironLeggings',
  feet: 'ironBoots'
};

test('armor catalog and keys are fixed and frozen', () => {
  assert.deepEqual(IRON_ARMOR, [
    { key: 'ironHelmet', slot: 'head', name: '铁头盔', iron: 5, reduction: 10 },
    { key: 'ironChestplate', slot: 'chest', name: '铁胸甲', iron: 8, reduction: 15 },
    { key: 'ironLeggings', slot: 'legs', name: '铁护腿', iron: 7, reduction: 10 },
    { key: 'ironBoots', slot: 'feet', name: '铁靴', iron: 4, reduction: 5 }
  ]);
  assert.deepEqual(ARMOR_ITEM_KEYS, [
    'ironHelmet', 'ironChestplate', 'ironLeggings', 'ironBoots',
    'diamondHelmet', 'diamondChestplate', 'diamondLeggings', 'diamondBoots'
  ]);
  assert.deepEqual(ARMOR_SLOTS, ['head', 'chest', 'legs', 'feet']);
  assert.equal(Object.isFrozen(ARMOR_ITEMS), true);
  assert.equal(ARMOR_ITEMS.every(Object.isFrozen), true);
  assert.equal(Object.isFrozen(ARMOR_ITEM_KEYS), true);
  assert.equal(Object.isFrozen(ARMOR_SLOTS), true);
});

test('normalizeArmor keeps only matching items and returns every slot', () => {
  assert.deepEqual(normalizeArmor({
    head: 'ironHelmet',
    chest: 'ironHelmet',
    legs: undefined,
    feet: 'ironBoots',
    extra: 'ironChestplate'
  }), {
    head: 'ironHelmet',
    chest: null,
    legs: null,
    feet: 'ironBoots'
  });

  const inherited = Object.create({ head: 'ironHelmet' });
  assert.deepEqual(normalizeArmor(inherited), EMPTY_ARMOR);
});

test('legacy malformed armor values normalize as empty without throwing', () => {
  for (const raw of [null, undefined, [], 'ironHelmet', 40, true]) {
    assert.deepEqual(normalizeArmor(raw), EMPTY_ARMOR);
    assert.equal(armorReduction(raw), 0);
  }

  assert.deepEqual(normalizeArmor({
    head: { key: 'ironHelmet' },
    chest: 15,
    legs: ['ironLeggings'],
    feet: null
  }), EMPTY_ARMOR);
});

test('four iron pieces stack additively to forty percent', () => {
  assert.equal(armorReduction(FULL_ARMOR), 40);
  assert.deepEqual(ARMOR_SLOTS.map((slot) => ({ [slot]: FULL_ARMOR[slot] })), [
    { head: 'ironHelmet' },
    { chest: 'ironChestplate' },
    { legs: 'ironLeggings' },
    { feet: 'ironBoots' }
  ]);
  assert.equal(armorDamage(10, { head: 'ironHelmet' }), 9);
  assert.equal(armorDamage(10, { chest: 'ironChestplate' }), 9);
  assert.equal(armorDamage(10, { legs: 'ironLeggings' }), 9);
  assert.equal(armorDamage(10, { feet: 'ironBoots' }), 10);
  assert.equal(armorDamage(10, FULL_ARMOR), 6);
});

test('armorDamage rounds half up once and enforces positive-hit minimum', () => {
  assert.equal(armorDamage(15, { head: 'ironHelmet' }), 14);
  assert.equal(armorDamage(5, FULL_ARMOR), 3);
  assert.equal(armorDamage(2, { chest: 'ironChestplate' }), 2);
  assert.equal(armorDamage(0.1, FULL_ARMOR), 1);
  assert.equal(armorDamage(0, FULL_ARMOR), 0);
  assert.equal(armorDamage(-2, FULL_ARMOR), 0);
});

test('no armor preserves exact finite damage and invalid damage is zero', () => {
  for (const armor of [undefined, null, {}, { head: 'wrong' }]) {
    assert.equal(armorDamage(0.1, armor), 0.1);
    assert.equal(armorDamage(37.125, armor), 37.125);
  }

  for (const damage of [NaN, Infinity, -Infinity, '10', null]) {
    assert.equal(armorDamage(damage, FULL_ARMOR), 0);
  }
});

test('craft spends iron, gains one item, and preserves armor', () => {
  const inventory = { iron: 8, ironHelmet: 2 };
  const armor = FULL_ARMOR;
  const inventoryBefore = structuredClone(inventory);
  const armorBefore = structuredClone(armor);

  assert.deepEqual(getArmorChange(inventory, armor, 'craft', 'ironHelmet'), {
    ok: true,
    delta: { iron: -5, ironHelmet: 1 },
    armor: FULL_ARMOR
  });
  assert.deepEqual(inventory, inventoryBefore);
  assert.deepEqual(armor, armorBefore);
  assert.deepEqual(getArmorChange({ iron: 4 }, {}, 'craft', 'ironHelmet'), {
    ok: false,
    reason: 'materials'
  });
});

test('equip consumes loose stock and only fills the matching empty slot', () => {
  const inventory = { ironChestplate: 2 };
  const armor = { head: 'ironHelmet' };
  const inventoryBefore = structuredClone(inventory);
  const armorBefore = structuredClone(armor);

  assert.deepEqual(getArmorChange(inventory, armor, 'equip', 'ironChestplate'), {
    ok: true,
    delta: { ironChestplate: -1 },
    armor: {
      head: 'ironHelmet',
      chest: 'ironChestplate',
      legs: null,
      feet: null
    }
  });
  assert.deepEqual(inventory, inventoryBefore);
  assert.deepEqual(armor, armorBefore);
});

test('unequip clears the matching slot and returns one item', () => {
  assert.deepEqual(
    getArmorChange({ ironBoots: 1 }, FULL_ARMOR, 'unequip', 'ironBoots'),
    {
      ok: true,
      delta: { ironBoots: 1 },
      armor: {
        head: 'ironHelmet',
        chest: 'ironChestplate',
        legs: 'ironLeggings',
        feet: null
      }
    }
  );
});

test('equip and unequip reject already equipped and empty slots', () => {
  assert.deepEqual(
    getArmorChange({ ironHelmet: 1 }, FULL_ARMOR, 'equip', 'ironHelmet'),
    { ok: false, reason: 'equipped' }
  );
  assert.deepEqual(
    getArmorChange({}, {}, 'unequip', 'ironHelmet'),
    { ok: false, reason: 'empty' }
  );
  assert.deepEqual(
    getArmorChange({}, {}, 'equip', 'ironHelmet'),
    { ok: false, reason: 'stock' }
  );
});

test('inventory changes enforce safe integer bounds', () => {
  assert.deepEqual(getArmorChange({
    iron: Number.MAX_SAFE_INTEGER,
    ironHelmet: Number.MAX_SAFE_INTEGER - 1
  }, {}, 'craft', 'ironHelmet'), {
    ok: true,
    delta: { iron: -5, ironHelmet: 1 },
    armor: EMPTY_ARMOR
  });
  assert.deepEqual(getArmorChange({
    iron: 5,
    ironHelmet: Number.MAX_SAFE_INTEGER
  }, {}, 'craft', 'ironHelmet'), {
    ok: false,
    reason: 'overflow'
  });
  assert.deepEqual(getArmorChange({
    ironBoots: Number.MAX_SAFE_INTEGER
  }, FULL_ARMOR, 'unequip', 'ironBoots'), {
    ok: false,
    reason: 'overflow'
  });
});

test('malformed inventory, actions, and keys are invalid without mutation', () => {
  const inventory = { iron: 5, ironHelmet: 1 };
  const armor = { ...FULL_ARMOR };
  const before = structuredClone(inventory);

  for (const call of [
    [null, armor, 'craft', 'ironHelmet'],
    [[], armor, 'craft', 'ironHelmet'],
    [{ iron: -1 }, armor, 'craft', 'ironHelmet'],
    [{ iron: 1.5 }, armor, 'craft', 'ironHelmet'],
    [{ iron: Number.MAX_SAFE_INTEGER + 1 }, armor, 'craft', 'ironHelmet'],
    [inventory, armor, 'drop', 'ironHelmet'],
    [inventory, armor, 'craft', 'diamondHelmet']
  ]) {
    assert.deepEqual(getArmorChange(...call), {
      ok: false,
      reason: 'invalid'
    });
  }

  assert.deepEqual(
    getArmorChange(inventory, 'malformed', 'equip', 'ironHelmet'),
    {
      ok: true,
      delta: { ironHelmet: -1 },
      armor: {
        head: 'ironHelmet',
        chest: null,
        legs: null,
        feet: null
      }
    }
  );
  assert.deepEqual(inventory, before);
});

test('diamond upgrades consume only a gem, stay worn, and swap without loss', () => {
  let armor = FULL_ARMOR;
  for (const item of DIAMOND_ARMOR) {
    const iron = FULL_ARMOR[item.slot];
    const change = getArmorChange({ diamond: 1 }, armor, 'upgrade', iron);
    assert.deepEqual(change.delta, { diamond: -1 });
    assert.equal(change.armor[item.slot], item.key);
    assert.equal(armorReduction(change.armor), armorReduction(armor) + 5);
    assert.equal(getArmorChange({}, armor, 'upgrade', iron).ok, false);
    assert.equal(getArmorChange({ diamond: 2 }, {}, 'upgrade', iron).ok, false);
    armor = change.armor;
    assert.equal(getArmorChange({ diamond: 2 }, armor, 'upgrade', iron).ok, false);
    assert.equal(getArmorChange({}, armor, 'unequip', iron).ok, false);
    const off = getArmorChange({}, armor, 'unequip', item.key);
    assert.deepEqual(off.delta, { [item.key]: 1 });
    assert.deepEqual(getArmorChange(off.delta, off.armor, 'equip', item.key).armor, armor);
    assert.deepEqual(getArmorChange({ [iron]: 1 }, armor, 'equip', iron).delta,
      { [iron]: -1, [item.key]: 1 });
  }
  assert.equal(armorDamage(100, armor), 40);
  assert.equal(armorDamage(1, armor), 1);
  assert.equal(armorDamage(100, { ...FULL_ARMOR, head: armor.head, legs: armor.legs }), 50);
});
