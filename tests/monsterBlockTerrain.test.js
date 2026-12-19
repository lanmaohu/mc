import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { Texture, TextureLoader } from 'three';
import { createServer } from 'vite';
import { MONSTER_BLOCK_ID } from '../scripts/monsterBlockItems.js';

test('terrain has no wild monster blocks and manually placed blocks survive reload', async (t) => {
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
  assert.deepEqual(original.getMonsterBlockSources([spawn, distant], 50), []);
  original.drawDistance = 0;
  original.asyncLoading = false;
  original.generateChunk(1, 1);
  const chunk = original.getChunk(1, 1);
  for (let x = 0; x < 32; x++) for (let z = 0; z < 32; z++) for (let y = 0; y < 32; y++) {
    assert.notEqual(chunk.getBlock(x, y, z)?.id, MONSTER_BLOCK_ID);
  }

  const moved = { x: spawn.x, y: 22, z: spawn.z };
  original.addBlock(moved.x, moved.y, moved.z, MONSTER_BLOCK_ID, false);
  const reloaded = new World();
  reloaded.dataStore.data = JSON.parse(JSON.stringify(original.dataStore.data));
  assert.deepEqual(reloaded.getMonsterBlockSources([spawn], 50), [moved]);
  assert.equal(reloaded.getTerrainBlockId(moved.x, moved.y, moved.z), MONSTER_BLOCK_ID);
  assert.deepEqual(reloaded.getMonsterBlockSources([distant], 50), []);
});
