import assert from 'node:assert/strict';
import fs, {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  FEIYU_LANDMARK_SITES,
  parseFeiyuBlueprint,
  rotateFeiyuCell
} from '../scripts/feiyuLandmarkLayout.js';
import { blockEditKey } from '../scripts/multiplayer/blockEdits.js';
import {
  installFeiyuLandmarks,
  preflightFeiyuLandmarks
} from '../scripts/server/feiyuLandmarkInstall.js';
import { attachMultiplayerWebSocket } from '../scripts/server/mpServerPlugin.js';

const blueprint = parseFeiyuBlueprint(
  readFileSync(new URL('../docs/feiyu-web/blueprint.csv', import.meta.url), 'utf8')
);
const plan = JSON.parse(
  readFileSync(new URL('../scripts/server/feiyuLandmarkPlan.json', import.meta.url), 'utf8')
);

const EXPECTED_SITES = [
  { direction: 'north', x: 32, z: -37, y: 13, facing: '+Z', front: { x: 0, z: 8 } },
  { direction: 'south', x: 32, z: 101, y: 13, facing: '-Z', front: { x: 0, z: -8 } },
  { direction: 'east', x: 101, z: 32, y: 13, facing: '-X', front: { x: -8, z: 0 } },
  { direction: 'west', x: -37, z: 32, y: 11, facing: '+X', front: { x: 8, z: 0 } }
];

const EXPECTED_TERRAIN = [
  { direction: 'north', clear: 81, fill: 494 },
  { direction: 'south', clear: 67, fill: 67 },
  { direction: 'east', clear: 103, fill: 0 },
  { direction: 'west', clear: 111, fill: 130 }
];

function editKey(entry) {
  if (Array.isArray(entry)) {
    return blockEditKey({ x: entry[0], y: entry[1], z: entry[2] });
  }
  return blockEditKey(entry);
}

function localCellKey({ x, y, z, blockId }) {
  return `${x},${y},${z}:${blockId}`;
}

function columnKey({ x, z }) {
  return `${x},${z}`;
}

function parseColumnKey(key) {
  const [x, z] = key.split(',').map(Number);
  return { x, z };
}

function localizeCell(cell, site) {
  const dx = cell.x - site.x;
  const dz = cell.z - site.z;
  let x;
  let z;
  switch (site.facing) {
    case '+Z':
      x = dx;
      z = -dz;
      break;
    case '-Z':
      x = -dx;
      z = dz;
      break;
    case '-X':
      x = dz;
      z = dx;
      break;
    case '+X':
      x = -dz;
      z = -dx;
      break;
    default:
      throw new Error(`Unexpected facing ${site.facing}`);
  }
  return { x, y: cell.y - site.y, z, blockId: cell.blockId };
}

function createRoomFixture(t, room) {
  const directory = mkdtempSync(join(tmpdir(), 'mc-feiyu-landmarks-'));
  const filePath = join(directory, 'room_default.json');
  writeFileSync(filePath, JSON.stringify(room));
  t.after(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    directory,
    filePath,
    read: () => JSON.parse(readFileSync(filePath, 'utf8')),
    contents: () => readFileSync(filePath, 'utf8')
  };
}

function findCastleOverlap(room) {
  const castle = {
    generated: true,
    x: room.x,
    z: room.z,
    baseY: room.y - 2,
    chest: { x: room.x, y: room.y + 5, z: room.z }
  };
  return { ...room, castle };
}

class LocalFixtureClient extends EventEmitter {
  messages = [];
  waiters = [];
  writable = true;

  constructor(server) {
    super();
    server.emit('upgrade', {
      url: '/mp-ws?room=default',
      headers: { 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' }
    }, this, Buffer.alloc(0));
  }

  setNoDelay() {}

  write(frame) {
    if (typeof frame === 'string') return;
    const length = frame[1] & 0x7f;
    const offset = length === 126 ? 4 : length === 127 ? 10 : 2;
    const message = JSON.parse(frame.subarray(offset).toString('utf8'));
    this.messages.push(message);
    for (const waiter of [...this.waiters]) {
      if (!waiter.predicate(message)) continue;
      clearTimeout(waiter.timer);
      this.waiters.splice(this.waiters.indexOf(waiter), 1);
      waiter.resolve(message);
    }
  }

  send(message) {
    const payload = Buffer.from(JSON.stringify(message));
    const header = payload.length < 126
      ? Buffer.from([0x81, payload.length])
      : Buffer.from([0x81, 126, payload.length >> 8, payload.length & 0xff]);
    this.emit('data', Buffer.concat([header, payload]));
  }

  waitFor(type, predicate = () => true, timeoutMs = 5_000) {
    const existing = this.messages.findLast(
      (message) => message.type === type && predicate(message)
    );
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((waiter) => waiter.timer !== timer);
        reject(new Error(`Timed out waiting for WebSocket message ${type}`));
      }, timeoutMs);
      this.waiters.push({
        predicate: (message) => message.type === type && predicate(message),
        resolve,
        timer
      });
    });
  }

  close() {
    if (!this.writable) return;
    this.writable = false;
    this.emit('close');
  }

  destroy() { this.close(); }
}

test('the generated manifest keeps all four 69-cell sites supported on exact cardinal rotations', () => {
  assert.equal(blueprint.length, 1826);
  assert.deepEqual([...new Set(blueprint.map(({ y }) => y))].sort((a, b) => a - b),
    Array.from({ length: 19 }, (_, y) => y));
  assert.deepEqual(
    FEIYU_LANDMARK_SITES.map(({ direction, x, z, facing }) => ({ direction, x, z, facing })),
    EXPECTED_SITES.map(({ direction, x, z, facing }) => ({ direction, x, z, facing }))
  );
  assert.deepEqual(
    plan.sites.map(({ direction, x, z, y, facing }) => ({ direction, x, z, y, facing })),
    EXPECTED_SITES.map(({ direction, x, z, y, facing }) => ({ direction, x, z, y, facing }))
  );
  assert.ok(EXPECTED_SITES.every(({ x, z }) => Math.abs(x - 32) + Math.abs(z - 32) === 69));

  const manifestByKey = new Map(plan.blocks.map((cell) => [blockEditKey(cell), cell]));
  assert.equal(manifestByKey.size, plan.blocks.length);
  assert.ok(plan.blocks.every(({ x, y, z, blockId }) =>
    [x, y, z, blockId].every(Number.isSafeInteger) && y >= 0 && y <= 31
  ));

  const preflight = preflightFeiyuLandmarks(plan, { version: 1, blocks: [] });
  const terrainEdits = Object.values(preflight.terrain);
  const reportedClear = terrainEdits.flatMap(({ clear }) => clear).map(blockEditKey).sort();
  const plannedClear = plan.blocks.filter(({ blockId }) => blockId === 0).map(blockEditKey).sort();
  const reportedFill = terrainEdits.flatMap(({ fill }) => fill);
  assert.equal(preflight.status, 'ready');
  assert.equal(plan.blocks.length - reportedClear.length - reportedFill.length, 7304);
  assert.equal(reportedFill.length, 691);
  assert.equal(reportedClear.length, 362);
  assert.equal(plan.clearance.length, 7466);
  assert.equal(new Set(plan.clearance.map(blockEditKey)).size, plan.clearance.length);
  assert.deepEqual(reportedClear, plannedClear);
  assert.deepEqual(
    Object.entries(preflight.terrain).map(([direction, { clear, fill }]) =>
      ({ direction, clear: clear.length, fill: fill.length })),
    EXPECTED_TERRAIN
  );

  const canonicalBlueprint = blueprint.map(localCellKey).sort();
  const reportedClearKeys = new Set(reportedClear);
  const guardedAirKeys = new Set(plan.clearance.map(blockEditKey));
  const probe = { x: 2, y: 3, z: -4 };
  const exactRotations = [
    { direction: 'north', expected: { x: 34, y: 16, z: -33 } },
    { direction: 'south', expected: { x: 30, y: 16, z: 97 } },
    { direction: 'east', expected: { x: 97, y: 16, z: 34 } },
    { direction: 'west', expected: { x: -33, y: 14, z: 30 } }
  ];

  for (let index = 0; index < plan.sites.length; index++) {
    const site = plan.sites[index];
    const expectedSite = EXPECTED_SITES[index];
    assert.deepEqual(rotateFeiyuCell(probe, site), exactRotations[index].expected);

    const front = rotateFeiyuCell({ x: 0, y: 0, z: -8 }, site);
    assert.deepEqual(
      { x: front.x - site.x, z: front.z - site.z },
      expectedSite.front
    );

    const rotatedBlueprint = blueprint.map((cell) => ({
      ...rotateFeiyuCell(cell, site),
      blockId: cell.blockId
    }));
    const levels = [...new Set(rotatedBlueprint.map(({ y }) => y))].sort((a, b) => a - b);
    assert.deepEqual(levels, Array.from({ length: 19 }, (_, level) => site.y + level));
    assert.ok(levels.every((level) => level >= 0 && level <= 31));

    const localized = rotatedBlueprint.map((expected) => {
      const actual = manifestByKey.get(blockEditKey(expected));
      assert.ok(actual, `Missing ${site.direction} block at ${blockEditKey(expected)}`);
      assert.equal(actual.blockId, expected.blockId);
      return localCellKey(localizeCell(actual, site));
    }).sort();
    assert.deepEqual(localized, canonicalBlueprint);

    const foundation = blueprint.filter(({ y }) => y === 0)
      .map((cell) => rotateFeiyuCell(cell, site));
    const foundationColumns = new Set(foundation.map(columnKey));
    const fillsByColumn = new Map();
    for (const fill of preflight.terrain[site.direction].fill) {
      const key = columnKey(fill);
      assert.equal(fill.blockId, 3, `Unexpected ${site.direction} foundation material at ${key}`);
      assert.ok(foundationColumns.has(key), `Unsupported ${site.direction} fill at ${key}`);
      const levels = fillsByColumn.get(key) ?? [];
      levels.push(fill.y);
      fillsByColumn.set(key, levels);
    }
    for (const [key, levels] of fillsByColumn) {
      levels.sort((a, b) => a - b);
      assert.deepEqual(
        levels,
        Array.from({ length: levels.at(-1) - levels[0] + 1 }, (_, offset) =>
          levels[0] + offset
        ),
        `Gapped ${site.direction} foundation at ${key}`
      );
      assert.equal(levels.at(-1), site.y - 1, `${site.direction} fill at ${key} misses pedestal`);
      const naturalSupport = blockEditKey({ ...site, ...parseColumnKey(key), y: levels[0] - 1 });
      assert.equal(reportedClearKeys.has(naturalSupport), false);
      assert.equal(guardedAirKeys.has(naturalSupport), false);
      assert.equal(manifestByKey.has(naturalSupport), false);
    }
    for (const pedestal of foundation) {
      const actual = manifestByKey.get(blockEditKey({ ...pedestal, y: site.y }));
      assert.ok(actual && actual.blockId !== 0, `Missing ${site.direction} pedestal at ${columnKey(pedestal)}`);
      const bearing = blockEditKey({ ...pedestal, y: site.y - 1 });
      if (fillsByColumn.has(columnKey(pedestal))) {
        assert.ok(manifestByKey.get(bearing)?.blockId === 3,
          `Missing ${site.direction} foundation support at ${columnKey(pedestal)}`);
      } else {
        assert.equal(reportedClearKeys.has(bearing), false,
          `${site.direction} pedestal at ${columnKey(pedestal)} has no natural support`);
        assert.equal(guardedAirKeys.has(bearing), false,
          `${site.direction} pedestal at ${columnKey(pedestal)} has no natural support`);
        assert.equal(manifestByKey.has(bearing), false,
          `${site.direction} pedestal at ${columnKey(pedestal)} has an edited bearing cell`);
      }
    }
  }
});

test('saved empty edits and castle overlap block the complete migration without writing', (t) => {
  const editedEmpty = plan.blocks.find(({ blockId }) => blockId === 0);
  const editedSite = plan.sites.find((site) =>
    Math.abs(editedEmpty.x - site.x) <= 11 && Math.abs(editedEmpty.z - site.z) <= 11
  );
  assert.equal(editedSite.direction, 'north');

  const editedRoom = {
    version: 1,
    profiles: { DUMMY: { name: 'Dummy', inventory: { stone: 4 } } },
    blocks: [[editedEmpty.x, editedEmpty.y, editedEmpty.z, 0]]
  };
  const editedFixture = createRoomFixture(t, editedRoom);
  const editedPreflight = preflightFeiyuLandmarks(plan, editedRoom);
  assert.equal(editedPreflight.status, 'conflict');
  assert.deepEqual(editedPreflight.conflicts, [{
    x: editedEmpty.x,
    y: editedEmpty.y,
    z: editedEmpty.z,
    kind: 'saved-edit'
  }]);

  const beforeInstall = editedFixture.contents();
  assert.throws(
    () => installFeiyuLandmarks(editedFixture.directory),
    /conflicts.*preflight/i
  );
  assert.equal(editedFixture.contents(), beforeInstall);
  assert.equal(Object.hasOwn(editedFixture.read(), 'feiyuLandmarksVersion'), false);

  const southSite = plan.sites.find(({ direction }) => direction === 'south');
  const castleRoom = {
    version: 1,
    profiles: { DUMMY: { name: 'Dummy', inventory: {} } },
    blocks: [],
    castle: findCastleOverlap(southSite).castle
  };
  const castlePreflight = preflightFeiyuLandmarks(plan, castleRoom);
  assert.equal(castlePreflight.status, 'conflict');
  assert.ok(castlePreflight.conflicts.length > 0);
  assert.ok(castlePreflight.conflicts.every(({ kind }) => kind === 'castle'));
});

test('a durable marker makes reruns preserve intentional post-install changes', (t) => {
  const originalBlock = { x: 5, y: 12, z: 5, blockId: 3 };
  assert.equal(plan.blocks.some((cell) => blockEditKey(cell) === blockEditKey(originalBlock)), false);
  const originalRoom = {
    version: 1,
    sharedScore: { kills: 2, score: 40 },
    profiles: {
      KEEPER: {
        name: 'Keeper',
        inventory: { stone: 7 },
        activeSlot: 2,
        updatedAt: 1_000
      }
    },
    blocks: [[originalBlock.x, originalBlock.y, originalBlock.z, originalBlock.blockId]]
  };
  const fixture = createRoomFixture(t, originalRoom);

  const firstInstall = installFeiyuLandmarks(fixture.directory);
  assert.equal(firstInstall.status, 'installed');
  const installed = fixture.read();
  assert.equal(installed.feiyuLandmarksVersion, plan.version);
  assert.deepEqual(installed.profiles, originalRoom.profiles);
  assert.deepEqual(installed.sharedScore, originalRoom.sharedScore);
  assert.equal(installed.blocks.length, originalRoom.blocks.length + plan.blocks.length);
  assert.ok(installed.blocks.some((entry) => editKey(entry) === editKey(originalBlock)));

  const landmark = plan.blocks.find(({ blockId }) => blockId !== 0);
  const landmarkKey = blockEditKey(landmark);
  const landmarkIndex = installed.blocks.findIndex((entry) => editKey(entry) === landmarkKey);
  assert.notEqual(landmarkIndex, -1);
  installed.blocks[landmarkIndex] = [landmark.x, landmark.y, landmark.z, 0];
  installed.blocks.push([100, 5, 100, 3]);
  installed.profiles.KEEPER.inventory.stone = 9;
  writeFileSync(fixture.filePath, JSON.stringify(installed));
  const afterPostInstallChanges = fixture.contents();

  const rerun = installFeiyuLandmarks(fixture.directory);
  assert.equal(rerun.status, 'already-installed');
  assert.equal(fixture.contents(), afterPostInstallChanges);
  const preserved = fixture.read();
  assert.ok(preserved.blocks.some((entry) =>
    editKey(entry) === landmarkKey && entry[3] === 0
  ));
  assert.ok(preserved.blocks.some((entry) => editKey(entry) === '100,5,100'));
  assert.equal(preserved.profiles.KEEPER.inventory.stone, 9);
});

test('a failed atomic install write leaves the room untouched and can be retried', (t) => {
  const fixture = createRoomFixture(t, {
    version: 1,
    profiles: { DUMMY: { name: 'Dummy', inventory: { stone: 1 } } },
    blocks: [[5, 12, 5, 3]]
  });
  const beforeInstall = fixture.contents();

  const rename = t.mock.method(fs, 'renameSync', () => {
    throw Object.assign(new Error('Fixture rename failure'), { code: 'EIO' });
  });
  try {
    assert.throws(() => installFeiyuLandmarks(fixture.directory), { code: 'EIO' });
  } finally {
    rename.mock.restore();
  }

  assert.equal(fixture.contents(), beforeInstall);
  assert.equal(readdirSync(fixture.directory).some((name) => name.includes('.tmp.')), false);
  assert.equal(Object.hasOwn(fixture.read(), 'feiyuLandmarksVersion'), false);

  const retry = installFeiyuLandmarks(fixture.directory);
  assert.equal(retry.status, 'installed');
  assert.equal(fixture.read().feiyuLandmarksVersion, plan.version);
});

test('two fixture clients receive the full installed room and profiles survive reconnect', {
  timeout: 15_000
}, async (t) => {
  const originalBlock = [5, 12, 5, 3];
  const originalRoom = {
    version: 1,
    sharedScore: { kills: 2, score: 40 },
    dayNight: { timeOfDay: 0.75, dayCount: 3 },
    profiles: {
      OLDKEEPER: {
        name: 'OldKeeper',
        inventory: { stone: 11 },
        health: 88,
        activeSlot: 2,
        updatedAt: 1_000
      }
    },
    blocks: [originalBlock]
  };
  const fixture = createRoomFixture(t, originalRoom);
  const server = new EventEmitter();
  attachMultiplayerWebSocket(server, {
    saveDir: fixture.directory,
    installFeiyuLandmarks: true
  });

  const clients = new Set();
  t.after(() => {
    for (const client of clients) client.close();
    server.emit('close');
  });

  const installedRoom = fixture.read();
  const expectedKeys = new Set(installedRoom.blocks.map(editKey));
  const planByKey = new Map(plan.blocks.map((cell) => [blockEditKey(cell), cell]));
  assert.equal(expectedKeys.size, originalRoom.blocks.length + plan.blocks.length);

  async function join(name, extra = {}) {
    const client = new LocalFixtureClient(server);
    clients.add(client);
    client.send({
      type: 'join',
      name,
      profileSaveSessions: true,
      retrySafeSaveSessions: true,
      x: 32,
      y: 22,
      z: 32,
      yaw: 0,
      ...extra
    });
    return { client, init: await client.waitFor('init') };
  }

  function assertFullRoomInit(init) {
    assert.equal(init.blocks.length, expectedKeys.size);
    const delivered = new Map(init.blocks.map((cell) => [blockEditKey(cell), cell]));
    assert.equal(delivered.size, expectedKeys.size);
    assert.ok([...expectedKeys].every((key) => delivered.has(key)));
    for (const [key, expected] of planByKey) {
      assert.deepEqual(delivered.get(key), expected);
    }
    assert.deepEqual(init.sharedScore, originalRoom.sharedScore);
    assert.deepEqual(init.dayNight, originalRoom.dayNight);
  }

  const first = await join('OldKeeper');
  const second = await join('Witness');
  assertFullRoomInit(first.init);
  assertFullRoomInit(second.init);
  assert.equal(first.init.savedProfile.name, 'OldKeeper');
  assert.equal(first.init.savedProfile.inventory.stone, 11);
  assert.equal(first.init.savedProfile.health, 88);
  assert.equal(first.init.savedProfile.activeSlot, 2);
  assert.equal(second.init.savedProfile, null);

  const leave = second.client.waitFor(
    'player_leave',
    (message) => message.name === 'OldKeeper'
  );
  first.client.close();
  await leave;
  const resumed = await join('OldKeeper', { saveSession: first.init.saveSession });
  assert.equal(resumed.init.saveSessionResumed, true);
  assert.equal(resumed.init.saveSession, first.init.saveSession);
  assertFullRoomInit(resumed.init);
  assert.equal(resumed.init.savedProfile.name, 'OldKeeper');
  assert.equal(resumed.init.savedProfile.inventory.stone, 11);
  assert.equal(fixture.read().feiyuLandmarksVersion, plan.version);
});
