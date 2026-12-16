import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { Texture, TextureLoader } from 'three';
import { createServer } from 'vite';
import { MONSTER_BLOCK_ID } from '../scripts/monsterBlockItems.js';

test('surface monster blocks are deterministic and the saved edit takes priority on reload', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: { server: new EventEmitter() }, watch: null }
  });
  t.after(() => vite.close());
  const loadTexture = TextureLoader.prototype.load;
  TextureLoader.prototype.load = () => new Texture();
  let World;
  try {
    ({ World } = await vite.ssrLoadModule('/scripts/world.js'));
  } finally {
    TextureLoader.prototype.load = loadTexture;
  }
  const document = globalThis.document;
  globalThis.document = { addEventListener() {} };
  t.after(() => {
    if (document === undefined) delete globalThis.document;
    else globalThis.document = document;
  });

  const original = new World();
  const spawn = { x: 32, z: 32 };
  const distant = { x: -188, z: 196 };
  const nearSpawn = original.getMonsterBlockSources([spawn], 24);
  const farAway = original.getMonsterBlockSources([distant], 48);
  assert.ok(nearSpawn.length > 0);
  assert.ok(farAway.length > 0);
  assert.deepEqual(new World().getMonsterBlockSources([spawn], 24), nearSpawn);
  const chunks = farAway.map(({ x, z }) => `${Math.floor(x / 32)},${Math.floor(z / 32)}`);
  assert.equal(new Set(chunks).size, chunks.length);

  const removed = nearSpawn[0];
  const moved = { x: spawn.x, y: 22, z: spawn.z };
  assert.equal(original.getTerrainBlockId(removed.x, removed.y, removed.z), MONSTER_BLOCK_ID);
  original.removeBlock(removed.x, removed.y, removed.z);
  original.addBlock(moved.x, moved.y, moved.z, MONSTER_BLOCK_ID);
  const reloaded = new World();
  reloaded.dataStore.data = JSON.parse(JSON.stringify(original.dataStore.data));
  const afterReload = reloaded.getMonsterBlockSources([spawn], 24);
  assert.ok(afterReload.some(block => block.x === moved.x && block.y === moved.y && block.z === moved.z));
  assert.equal(reloaded.getTerrainBlockId(removed.x, removed.y, removed.z), 0);
  assert.ok(!afterReload.some(block => block.x === removed.x && block.y === removed.y && block.z === removed.z));
});
