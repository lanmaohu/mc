import assert from 'node:assert/strict';
import test from 'node:test';
import {
  armorPanelHasContent,
  resetArmorPanelState,
  syncArmorPanelState,
  toggleArmorPanelState,
} from '../scripts/armorPanelState.js';

test('armor content distinguishes empty armor, backpack stock, and equipped armor', () => {
  assert.equal(armorPanelHasContent({}, {}), false);
  assert.equal(armorPanelHasContent({ head: 'wrong' }, { iron: 99 }), false);
  assert.equal(armorPanelHasContent({}, { ironHelmet: 1 }), true);
  assert.equal(armorPanelHasContent({}, { diamondBoots: 2 }), true);
  assert.equal(armorPanelHasContent({ chest: 'ironChestplate' }, {}), true);
  assert.equal(armorPanelHasContent({ feet: 'diamondBoots' }, { diamondBoots: -1 }), true);
  assert.equal(armorPanelHasContent(null, { ironHelmet: 0 }), false);
});

test('empty armor starts collapsed and either stock or worn armor starts expanded', () => {
  assert.equal(resetArmorPanelState(false).expanded, false);
  assert.equal(resetArmorPanelState(true).expanded, true);
  assert.equal(syncArmorPanelState(resetArmorPanelState(false), true).expanded, true);
  assert.equal(syncArmorPanelState(resetArmorPanelState(true), false).expanded, false);
});

test('manual expansion of empty armor survives ordinary refreshes', () => {
  let state = resetArmorPanelState(false);
  state = toggleArmorPanelState(state, false);
  assert.equal(state.expanded, true);

  state = syncArmorPanelState(state, false);
  state = syncArmorPanelState(state, false);
  assert.equal(state.expanded, true);
});

test('new armor after manual collapse opens automatically, while an existing panel stays collapsed', () => {
  let fresh = resetArmorPanelState(false);
  fresh = toggleArmorPanelState(fresh, false);
  fresh = toggleArmorPanelState(fresh, false);
  assert.equal(fresh.expanded, false);
  fresh = syncArmorPanelState(fresh, true);
  assert.equal(fresh.expanded, true);

  let existing = resetArmorPanelState(true);
  existing = toggleArmorPanelState(existing, true);
  assert.equal(existing.expanded, false);
  existing = syncArmorPanelState(existing, true);
  assert.equal(existing.expanded, false);
});

test('reopening resets to the real inventory and rapid toggles remain consistent', () => {
  assert.equal(resetArmorPanelState(false).expanded, false);
  assert.equal(resetArmorPanelState(true).expanded, true);

  let state = resetArmorPanelState(false);
  for (const expected of [true, false, true, false, true]) {
    state = toggleArmorPanelState(state, false);
    assert.equal(state.expanded, expected);
  }
});
