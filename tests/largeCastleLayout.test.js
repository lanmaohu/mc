import assert from 'node:assert/strict';
import test from 'node:test';
import { CASTLE_BLOCK } from '../scripts/castleBuilder.js';
import { FEIYU_LANDMARK_SITES } from '../scripts/feiyuLandmarkLayout.js';
import {
  LARGE_CASTLE_SPAWNER_ID,
  buildLargeCastleLayout,
  findLargeCastleSite,
  getLargeCastleBounds,
  getLargeCastleKingPost,
  isInsideLargeCastle,
  isLargeCastleExitOpen,
  isLargeCastleSite,
  isLargeCastleTerrainSuitable
} from '../scripts/largeCastleLayout.js';
import { createLargeCastleTerrainReader } from '../scripts/largeCastleTerrain.js';

const site = { x: 112, z: 88, baseY: 10 };
const key = (x, y, z) => `${x},${y},${z}`;
const flat = (_x, y, _z) => y <= 10 ? CASTLE_BLOCK.stone : CASTLE_BLOCK.empty;
const layoutBlocks = ({ blocks }) => new Map(blocks.map(({ x, y, z, id }) => [key(x, y, z), id]));

test('builds a 45-by-45 castle within world height with exactly five unique spawner blocks', () => {
  const layout = buildLargeCastleLayout(site);
  const map = layoutBlocks(layout);
  const { minX, maxX, minY, maxY, minZ, maxZ } = layout.bounds;
  assert.equal(maxX - minX + 1, 45);
  assert.equal(maxZ - minZ + 1, 45);
  assert.equal(map.size, layout.blocks.length);
  assert.ok(layout.blocks.every(({ x, y, z }) =>
    x >= minX && x <= maxX && y >= minY && y <= maxY && z >= minZ && z <= maxZ));
  assert.equal(layout.blocks.filter(({ id }) => id === LARGE_CASTLE_SPAWNER_ID).length, 5);
  assert.deepEqual(layout.spawners.map(({ x, z }) => [x - site.x, z - site.z]),
    [[-18, 18], [-18, -18], [0, -10], [18, -18], [18, 18]]);
  for (const { x, y, z } of layout.spawners) {
    assert.equal(map.get(key(x, y, z)), LARGE_CASTLE_SPAWNER_ID);
  }
});

test('south gate connects all five rooms and each spawn point has floor and headroom', () => {
  const layout = buildLargeCastleLayout(site);
  const map = layoutBlocks(layout);
  const { baseY } = site;
  const { maxZ } = layout.bounds;
  const move = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const accessible = (x, z) => map.get(key(x, baseY, z)) === CASTLE_BLOCK.stone &&
    map.get(key(x, baseY + 1, z)) === CASTLE_BLOCK.empty &&
    map.get(key(x, baseY + 2, z)) === CASTLE_BLOCK.empty;
  const reachable = new Set();
  const visit = [[site.x, maxZ]];
  for (let i = 0; i < visit.length; i++) {
    const [x, z] = visit[i];
    const cell = key(x, baseY, z);
    if (reachable.has(cell) || !accessible(x, z)) continue;
    reachable.add(cell);
    for (const [dx, dz] of move) visit.push([x + dx, z + dz]);
  }

  const king = getLargeCastleKingPost(site);
  assert.deepEqual(king, { x: site.x, y: site.baseY + 0.5, z: site.z });
  assert.ok(reachable.has(key(king.x, site.baseY, king.z)), 'central hall is reachable from south gate');
  assert.equal(map.get(key(king.x, site.baseY + 6, king.z)), CASTLE_BLOCK.stone);
  assert.equal(map.get(key(king.x + 4, site.baseY + 1, king.z)), CASTLE_BLOCK.stone);
  for (const spawner of layout.spawners) {
    assert.ok(isLargeCastleExitOpen(spawner, (x, y, z) => map.get(key(x, y, z))));
    for (const { x, y, z } of spawner.positions) {
      assert.equal(y, baseY + 0.5);
      assert.ok(reachable.has(key(x, baseY, z)), `gate cannot reach ${x},${z}`);
    }
  }
});

test('closed, unloaded or unsupported doorway lanes do not count as open', () => {
  const layout = buildLargeCastleLayout(site);
  const map = layoutBlocks(layout);
  const [spawner] = layout.spawners;
  const getBlockId = (x, y, z) => map.get(key(x, y, z));
  const [a, b, c] = spawner.exit;
  map.set(key(a.x, a.y, a.z), CASTLE_BLOCK.stone);
  map.delete(key(b.x, b.y, b.z));
  assert.ok(isLargeCastleExitOpen(spawner, getBlockId));
  map.set(key(c.x, c.y - 1, c.z), CASTLE_BLOCK.empty);
  assert.equal(isLargeCastleExitOpen(spawner, getBlockId), false);
});

test('chooses deterministic, protected sites and tries another site when edited', () => {
  const primary = findLargeCastleSite({ seed: 0, getTerrainBlockId: flat });
  assert.deepEqual(primary, site);
  const occupied = getLargeCastleBounds(primary);
  const alternative = findLargeCastleSite({
    seed: 0,
    getTerrainBlockId: flat,
    hasEditsInBounds: area => area.minX === occupied.minX && area.minZ === occupied.minZ
  });
  assert.ok(isLargeCastleSite(alternative));
  assert.notDeepEqual(alternative, primary);
  assert.notDeepEqual(findLargeCastleSite({ seed: 1, getTerrainBlockId: flat }), primary);
  assert.notDeepEqual(findLargeCastleSite({
    seed: 0, getTerrainBlockId: flat, protectedSites: [primary]
  }), primary);
  const blockedGate = (x, y, z) => z === occupied.maxZ + 1 && Math.abs(x - primary.x) <= 1 && y === 11
    ? 6
    : flat(x, y, z);
  assert.equal(isLargeCastleTerrainSuitable(primary, blockedGate), false);
  assert.notDeepEqual(findLargeCastleSite({ getTerrainBlockId: blockedGate }), primary);
  assert.equal(findLargeCastleSite({ getTerrainBlockId: () => null }), null);
  assert.equal(findLargeCastleSite({ getTerrainBlockId: flat, hasEditsInBounds: () => true }), null);
  assert.equal(findLargeCastleSite({ getTerrainBlockId: flat, waterY: 10 }), null);
  assert.equal(isLargeCastleSite({ x: 32, z: 32, baseY: 10 }), false);
  assert.equal(isLargeCastleSite({ ...site, baseY: 21 }), false);
  for (const point of FEIYU_LANDMARK_SITES) {
    assert.ok(Math.abs(point.x - primary.x) > 36 || Math.abs(point.z - primary.z) > 36);
  }
});

test('locates walkable dry ground on the default seed and other real terrain seeds', () => {
  for (const seed of [0, 1, 17, 43, 1024, 9999]) {
    const getTerrainBlockId = createLargeCastleTerrainReader({ seed });
    const result = findLargeCastleSite({ seed, getTerrainBlockId });
    assert.ok(isLargeCastleTerrainSuitable(result, getTerrainBlockId), `site missing for seed ${seed}`);
    const outsideZ = getLargeCastleBounds(result).maxZ + 1;
    for (let dx = -1; dx <= 1; dx++) {
      const x = result.x + dx;
      assert.equal(getTerrainBlockId(x, result.baseY - 1, outsideZ), CASTLE_BLOCK.stone);
      assert.equal(getTerrainBlockId(x, result.baseY + 2, outsideZ), CASTLE_BLOCK.empty);
    }
  }
});

test('castle activation bounds include courtyard and exclude the foundation and outside', () => {
  const { x, z, baseY } = site;
  assert.equal(isInsideLargeCastle(site, { x, y: baseY + 0.5, z }), true);
  assert.equal(isInsideLargeCastle(site, { x, y: baseY - 0.5, z }), false);
  assert.equal(isInsideLargeCastle(site, { x, y: baseY + 0.5, z: z + 23 }), false);
  assert.equal(isInsideLargeCastle(null, { x, y: baseY + 0.5, z }), false);
});
