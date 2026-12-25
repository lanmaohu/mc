import assert from 'node:assert/strict';
import test from 'node:test';
import { FirstNightGuide } from '../scripts/firstNightGuide.js';

function makeStorage(initial = {}) {
  const records = new Map(Object.entries(initial));
  let writes = 0;
  return {
    getItem: (key) => records.get(key) ?? null,
    setItem: (key, value) => {
      writes += 1;
      records.set(key, value);
    },
    get writes() {
      return writes;
    }
  };
}

const keyFor = (worldKey = 'room:default', profileKey = 'HYF') =>
  `mc-first-night:${JSON.stringify([worldKey, profileKey])}`;

const day = {
  ready: true,
  worldKey: 'room:default',
  profileKey: 'HYF',
  dayCount: 1,
  isNight: false,
  inventory: {},
  weaponTier: 0
};

test('daytime guide follows real inventory at any day count and completes on a placed door', () => {
  const storage = makeStorage();
  const guide = new FirstNightGuide({ storage });
  const oldDay = { ...day, dayCount: 100 };

  assert.deepEqual(guide.update(oldDay).guide, { step: 1, text: '采集原木 0/3' });
  assert.deepEqual(guide.update({ ...oldDay, inventory: { tree: 2 } }).guide, {
    step: 1, text: '采集原木 2/3'
  });
  assert.deepEqual(guide.update({ ...oldDay, inventory: { tree: 3 } }).guide, {
    step: 2, text: '制作木门'
  });
  assert.deepEqual(guide.update({ ...oldDay, inventory: { tree: 3, door: 1 } }).guide, {
    step: 3, text: '直接放置木门'
  });

  assert.equal(guide.recordDoorPlaced(), true);
  assert.equal(guide.recordDoorPlaced(), false);
  assert.equal(guide.update({ ...oldDay, inventory: { door: 1 } }).guide, null);
  assert.equal(new FirstNightGuide({ storage }).update(oldDay).guide, null);
});

test('night replaces the guide until dawn, while placing a door still completes it', () => {
  const guide = new FirstNightGuide();
  assert.deepEqual(guide.update({ ...day, dayCount: 100, isNight: true }).guide, {
    step: 0, text: '先找掩体，天亮再继续'
  });
  assert.equal(guide.recordDoorPlaced(), true);
  assert.equal(guide.update({ ...day, isNight: false, inventory: { door: 1 } }).guide, null);

  const second = new FirstNightGuide();
  assert.equal(second.update({ ...day, isNight: true, inventory: { door: 1 } }).guide.step, 0);
  assert.equal(second.update({ ...day, inventory: { door: 1 } }).guide.step, 3);
});

test('online authority fully controls the guide without loading or changing local status', () => {
  const storage = makeStorage({
    [keyFor()]: JSON.stringify({ status: 'completed', finished: true })
  });
  const guide = new FirstNightGuide({ storage });
  const onlineDay = { ...day, status: 'active', inventory: { tree: 2 } };

  assert.deepEqual(guide.update(onlineDay).guide, { step: 1, text: '采集原木 2/3' });
  assert.equal(guide.update({ ...onlineDay, isNight: true }).guide.step, 0);
  assert.equal(guide.update({ ...onlineDay, status: 'skipped' }).guide, null);
  assert.equal(guide.update({ ...onlineDay, status: 'completed' }).guide, null);
  assert.equal(guide.skip(), false);
  assert.equal(guide.replay(), false);
  assert.equal(guide.recordDoorPlaced(), false);
  assert.equal(storage.writes, 0);

  assert.equal(guide.update({ ...day, inventory: { tree: 2 } }).guide, null);
});

test('online material reminders remain independent from the authoritative guide state', () => {
  const storage = makeStorage();
  const guide = new FirstNightGuide({ storage });
  const hidden = { ...day, status: 'completed' };
  guide.update(hidden);
  const awards = guide.update({
    ...hidden,
    inventory: { tree: 2, stone: 4, coal: 6, iron: 6 }
  });

  assert.equal(awards.guide, null);
  assert.equal(awards.notices.length, 2);
  assert.deepEqual(JSON.parse(storage.getItem(keyFor())), {
    weaponHintSeen: true,
    fistHintSeen: true
  });
  assert.equal(new FirstNightGuide({ storage }).update(hidden).guide, null);
  assert.deepEqual(guide.update({
    ...hidden,
    inventory: { tree: 2, stone: 4, coal: 6, iron: 6 }
  }).notices, []);
});

test('skip survives reopening per room and player, and replay restores only the guide', () => {
  const storage = makeStorage();
  const guide = new FirstNightGuide({ storage });
  assert.equal(guide.skip(), false);
  assert.equal(guide.update(day).guide.step, 1);
  assert.equal(guide.skip(), true);
  assert.equal(guide.update(day).guide, null);
  assert.equal(new FirstNightGuide({ storage }).update(day).guide, null);

  assert.equal(guide.replay(), true);
  assert.equal(guide.replay(), false);
  assert.equal(guide.update(day).guide.step, 1);
  assert.equal(new FirstNightGuide({ storage }).update(day).guide.step, 1);
  assert.equal(guide.update({ ...day, profileKey: 'HB', inventory: { door: 1 } }).guide.step, 3);
  assert.equal(guide.update({ ...day, worldKey: 'offline:survival' }).guide.step, 1);
});

test('an existing profile with no record starts silently and can replay from the menu', () => {
  const storage = makeStorage();
  const guide = new FirstNightGuide({ storage });
  assert.equal(guide.update({ ...day, existingProfile: true }).guide, null);
  assert.equal(guide.replay(), true);
  assert.equal(guide.update(day).guide.step, 1);

  const reopened = new FirstNightGuide({ storage });
  assert.equal(reopened.update(day).guide.step, 1);
  assert.equal(reopened.skip(), true);
  assert.equal(reopened.update(day).guide, null);
  assert.equal(reopened.replay(), true);
});

test('legacy skip and completion stay silent, while a legacy active step uses current inventory', () => {
  const skippedStorage = makeStorage({
    [keyFor()]: JSON.stringify({ step: 1, finished: true })
  });
  assert.equal(new FirstNightGuide({ storage: skippedStorage }).update(day).guide, null);

  const completedStorage = makeStorage({
    [keyFor()]: JSON.stringify({ step: 3, finished: true })
  });
  assert.equal(new FirstNightGuide({ storage: completedStorage }).update(day).guide, null);

  const activeStorage = makeStorage({
    [keyFor()]: JSON.stringify({ step: 2, finished: false })
  });
  assert.deepEqual(new FirstNightGuide({ storage: activeStorage }).update(day).guide, {
    step: 1, text: '采集原木 0/3'
  });
});

test('material thresholds remain independent from skipping and are persisted once', () => {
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
  assert.equal(reopened.update(day).guide, null);
});

test('steady frames do not write storage and incomplete input produces no prompt', () => {
  const storage = makeStorage();
  const guide = new FirstNightGuide({ storage });
  guide.update(day);
  assert.equal(storage.writes, 1);
  for (let frame = 0; frame < 20; frame += 1) guide.update(day);
  assert.equal(storage.writes, 1);
  assert.deepEqual(guide.update({ ...day, ready: false }), { guide: null, notices: [] });
  assert.deepEqual(guide.update({ ...day, dayCount: 0 }), { guide: null, notices: [] });
});

test('joining late or restoring inventory only establishes a material baseline', () => {
  const guide = new FirstNightGuide();
  const old = { ...day, dayCount: 4 };
  const rich = {
    ...old,
    inventory: { tree: 2, stone: 4, coal: 6, iron: 6 },
    weaponTier: 1
  };
  assert.deepEqual(guide.update({ ...day, isNight: true }), {
    guide: { step: 0, text: '先找掩体，天亮再继续' },
    notices: []
  });
  assert.deepEqual(guide.update({ ...old, ready: false }), { guide: null, notices: [] });
  assert.deepEqual(guide.update(rich).notices, []);
  guide.update(old);
  const loadedHint = guide.update(rich);
  assert.deepEqual(loadedHint.guide, { step: 1, text: '采集原木 2/3' });
  assert.equal(loadedHint.notices.length, 1);
  assert.match(loadedHint.notices[0], /拳头方块/);
});
