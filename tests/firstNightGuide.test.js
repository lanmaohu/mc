import assert from 'node:assert/strict';
import test from 'node:test';
import { FirstNightGuide } from '../scripts/firstNightGuide.js';

function makeStorage() {
  const records = new Map();
  return {
    getItem: (key) => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, value)
  };
}

const day = { ready: true, worldKey: 'room:default', profileKey: 'HYF',
  dayCount: 1, isNight: false, inventory: {}, weaponTier: 0 };

test('first night tracks resources and a full door, then closes at sunset', () => {
  const storage = makeStorage();
  const guide = new FirstNightGuide({ storage });
  assert.equal(guide.update(day).guide.step, 1);
  assert.equal(guide.update({ ...day, inventory: { tree: 3 } }).guide.step, 2);
  assert.equal(guide.recordDoorPlaced(), true);
  assert.equal(guide.recordDoorPlaced(), false);
  assert.deepEqual(new FirstNightGuide({ storage }).update(day).guide, {
    step: 3, text: '天黑前用墙和门挡住怪物'
  });
  assert.equal(guide.update({ ...day, isNight: true }).guide, null);
  assert.equal(new FirstNightGuide({ storage }).update(day).guide, null);
});

test('skip survives reopening and is separate for each room and player', () => {
  const storage = makeStorage();
  const guide = new FirstNightGuide({ storage });
  assert.equal(guide.skip(), false);
  assert.equal(guide.update(day).guide.step, 1);
  assert.equal(guide.skip(), true);
  assert.equal(new FirstNightGuide({ storage }).update(day).guide, null);
  assert.equal(guide.update({ ...day, profileKey: 'HB', inventory: { door: 1 } }).guide.step, 2);
  assert.equal(guide.update({ ...day, worldKey: 'offline:survival' }).guide.step, 1);
});

test('material thresholds each trigger once in order after a skipped guide', () => {
  const storage = makeStorage();
  const guide = new FirstNightGuide({ storage });
  const rich = { ...day, inventory: { tree: 2, stone: 4, coal: 6, iron: 6 } };
  guide.update(day);
  guide.skip();
  const awards = guide.update(rich);
  assert.equal(awards.guide, null);
  assert.match(awards.notices[0], /一阶武器/);
  assert.match(awards.notices[1], /拳头方块/);
  guide.update(day);
  assert.deepEqual(guide.update(rich).notices, []);
  const reopened = new FirstNightGuide({ storage });
  reopened.update(day);
  assert.deepEqual(reopened.update(rich).notices, []);
});

test('joining late or restoring inventory only establishes a material baseline', () => {
  const guide = new FirstNightGuide();
  const old = { ...day, dayCount: 4 };
  const rich = { ...old, inventory: { tree: 2, stone: 4, coal: 6, iron: 6 }, weaponTier: 1 };
  assert.deepEqual(guide.update({ ...day, isNight: true }), { guide: null, notices: [] });
  assert.deepEqual(guide.update({ ...old, ready: false }), { guide: null, notices: [] });
  assert.deepEqual(guide.update(rich), { guide: null, notices: [] });
  guide.update(old);
  const loadedHint = guide.update(rich);
  assert.equal(loadedHint.guide, null);
  assert.equal(loadedHint.notices.length, 1);
  assert.match(loadedHint.notices[0], /拳头方块/);
});
