import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { DataStore } from '../scripts/dataStore.js';
import { buildLargeCastleLayout, LARGE_CASTLE_KING_ID, LARGE_CASTLE_SPAWNER_ID } from '../scripts/largeCastleLayout.js';
import { LargeCastleClient } from '../scripts/multiplayer/largeCastleClient.js';
import { readOfflineWorld, saveOfflineWorld } from '../scripts/offlineWorld.js';

function createWorld(saved) {
  const world = {
    chunkSize: { width: 32, height: 32 },
    params: { seed: 0, terrain: { waterOffset: 4 } },
    dataStore: new DataStore(),
    worldToChunkCoords(x, y, z) {
      return { chunk: { x: 0, z: 0 }, block: { x, y, z } };
    },
    getTerrainBlockId(x, y, z) {
      return this.dataStore.get(0, 0, x, y, z) ?? (y <= 10 ? 3 : 0);
    },
    applyStructureEdits(edits) {
      for (const { x, y, z, id } of edits) this.dataStore.set(0, 0, x, y, z, id);
    }
  };
  if (saved) world.dataStore.data = saved.data;
  return world;
}

function createClient(world, player, saved) {
  const mobs = {
    mobs: [],
    remotePlayers: [],
    canSpawnMobAt: () => true,
    spawnMobAtPosition(typeKey, position, { id }) {
      const mob = { typeKey, position, mobId: id };
      this.mobs.push(mob);
      return mob;
    },
    removeMob(mob) {
      this.mobs.splice(this.mobs.indexOf(mob), 1);
    }
  };
  const client = new LargeCastleClient(world, player, mobs);
  client.restoreOffline(saved?.largeCastle);
  return { client, mobs };
}

test('offline generation and successful spawns persist atomically, including on reload and at the cap', t => {
  const storage = new Map();
  const previous = globalThis.localStorage;
  let failWrites = false;
  globalThis.localStorage = {
    getItem: key => storage.get(key),
    setItem(key, value) {
      if (failWrites) throw new Error('simulated storage limit');
      storage.set(key, value);
    }
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  });

  const oldTower = { generated: true, x: 70, z: 32, baseY: 10 };
  const player = { position: new Vector3(32, 11, 32), isActive: true, isDead: false };
  const world = createWorld();
  const oldCastleClient = createClient(world, player);
  const regularCount = mobs => mobs.mobs.filter(mob => mob.mobId !== LARGE_CASTLE_KING_ID).length;
  const advance = seconds =>
    oldCastleClient.client.updateOffline(seconds, edits => saveOfflineWorld(world, oldTower, edits), () => {});

  failWrites = true;
  advance(1);
  assert.equal(world.offlineLargeCastle, null);
  failWrites = false;
  advance(10);
  const initial = readOfflineWorld();
  const { site } = initial.largeCastle;
  assert.deepEqual(initial.castle, oldTower);
  assert.equal(Object.values(initial.data).filter(id => id === LARGE_CASTLE_SPAWNER_ID).length, 5);
  player.position.set(site.x, site.baseY + 0.5, site.z);
  advance(4.99);
  assert.equal(regularCount(oldCastleClient.mobs), 0);
  failWrites = true;
  advance(0.01);
  assert.equal(regularCount(oldCastleClient.mobs), 0);
  assert.equal(readOfflineWorld().largeCastle.progress.count, 0);
  failWrites = false;
  advance(5);
  assert.equal(readOfflineWorld().largeCastle.progress.count, 1);
  const spawners = buildLargeCastleLayout(site).spawners;
  const removed = spawners[1];
  world.dataStore.set(0, 0, removed.x, removed.y, removed.z, 0);
  assert.equal(saveOfflineWorld(world, oldTower), true);

  const snapshot = readOfflineWorld();
  const reopenedWorld = createWorld(snapshot);
  const { client, mobs } = createClient(reopenedWorld, player, snapshot);
  const tick = seconds => client.updateOffline(seconds, edits => saveOfflineWorld(reopenedWorld, oldTower, edits), () => {});
  tick(4.99);
  assert.equal(regularCount(mobs), 0);
  tick(0.01);
  assert.equal(mobs.mobs.find(mob => mob.mobId !== LARGE_CASTLE_KING_ID).position.x, spawners[2].positions[0].x);
  assert.equal(readOfflineWorld().largeCastle.progress.nextSlot, 3);
  for (let count = 3; count <= 25; count++) {
    mobs.mobs.length = 0;
    tick(5);
    assert.equal(readOfflineWorld().largeCastle.progress.count, count);
  }
  mobs.mobs.length = 0;
  tick(60);
  assert.equal(regularCount(mobs), 0);
  assert.equal(readOfflineWorld().largeCastle.progress.count, 25);
});
