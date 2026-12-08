import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCastleLayout, CASTLE_BLOCK, CASTLE_GUARD_SLOTS, CASTLE_HALF, findCastleGuardPosts } from '../scripts/castleBuilder.js';
import { createCastleState, markCastleGuardsSpawned } from '../scripts/castleState.js';

const site = { x: 75, z: 32, baseY: 14 };
const key = (x, y, z) => `${x},${y},${z}`;

function createCastleTerrain() {
  const layout = buildCastleLayout(site);
  const ids = new Map(layout.blocks.map(({ x, y, z, id }) => [key(x, y, z), id]));
  const solid = new Set([CASTLE_BLOCK.stone, CASTLE_BLOCK.chest, CASTLE_BLOCK.doorClosed]);
  return {
    ids,
    canSpawn(typeKey, x, y, z) {
      const floor = Math.floor(y);
      if (!solid.has(ids.get(key(x, floor, z)))) return false;
      const clearance = typeKey === 'castleKing' ? 3 : 2;
      for (let by = floor + 1; by <= floor + clearance; by++) {
        if (solid.has(ids.get(key(x, by, z)))) return false;
      }
      return true;
    }
  };
}

test('castle guards use clear interior tiles on their original floors', () => {
  const { ids, canSpawn } = createCastleTerrain();
  const preferredKing = buildCastleLayout(site).guardPosts.find(({ typeKey }) => typeKey === 'castleKing');
  const { x, y, z } = preferredKing;
  ids.set(key(x, Math.ceil(y), z), CASTLE_BLOCK.stone);

  const posts = findCastleGuardPosts(site, canSpawn);
  assert.equal(posts.length, 7);
  assert.equal(new Set(posts.map((post) => key(post.x, post.y, post.z))).size, posts.length);
  const floor = site.baseY + 1;
  assert.deepEqual([...new Set(posts.map((post) => post.y))].sort((a, b) => a - b), [
    floor + 0.5, floor + 4.5, floor + 8.5
  ]);
  for (const post of posts) {
    assert.ok(Math.abs(post.x - site.x) < CASTLE_HALF && Math.abs(post.z - site.z) < CASTLE_HALF);
    assert.ok(canSpawn(post.typeKey, post.x, post.y, post.z));
  }
  const king = posts.find(({ typeKey }) => typeKey === 'castleKing');
  assert.equal(king.y, y);
  assert.notDeepEqual([king.x, king.z], [preferredKing.x, preferredKing.z]);
});

test('a blocked treasury never sends the castle king to a clear rooftop', () => {
  const { ids, canSpawn } = createCastleTerrain();
  const floor = site.baseY + 1;
  for (let x = site.x - 2; x <= site.x + 2; x++) {
    for (let z = site.z - 2; z <= site.z + 2; z++) {
      ids.set(key(x, floor + 9, z), CASTLE_BLOCK.stone);
    }
  }

  assert.ok(canSpawn('castleKing', site.x, floor + 12.5, site.z));
  assert.equal(findCastleGuardPosts(site, canSpawn).some(({ typeKey }) => typeKey === 'castleKing'), false);
});

test('an obstructed floor retries its own guards after a save or host handoff', () => {
  const { ids, canSpawn } = createCastleTerrain();
  const state = createCastleState({ generated: true, ...site, chest: buildCastleLayout(site).chest });
  const middleFloor = site.baseY + 5.5;
  const addedWalls = new Map();
  for (let x = site.x - 2; x <= site.x + 2; x++) {
    for (let z = site.z - 2; z <= site.z + 2; z++) {
      const cell = key(x, Math.ceil(middleFloor), z);
      addedWalls.set(cell, ids.get(cell));
      ids.set(cell, CASTLE_BLOCK.stone);
    }
  }

  const first = findCastleGuardPosts(site, canSpawn);
  assert.equal(first.length, 5);
  assert.ok(first.every(({ y }) => y !== middleFloor));
  assert.equal(markCastleGuardsSpawned(state, first.map(({ slot }) => slot)), true);
  assert.equal(state.guardsSpawned, false);

  const restored = createCastleState(JSON.parse(JSON.stringify(state)));
  const pending = CASTLE_GUARD_SLOTS.filter((slot) => !restored.guardSlots.includes(slot));
  assert.deepEqual(findCastleGuardPosts(site, canSpawn, pending), []);
  for (const [cell, block] of addedWalls) {
    if (block === undefined) ids.delete(cell);
    else ids.set(cell, block);
  }
  const retried = findCastleGuardPosts(site, canSpawn, pending);
  assert.equal(retried.length, 2);
  assert.ok(retried.every(({ y }) => y === middleFloor));
  assert.equal(markCastleGuardsSpawned(restored, retried.map(({ slot }) => slot)), true);
  assert.equal(restored.guardsSpawned, true);
  assert.equal(markCastleGuardsSpawned(restored, pending), false);
});
