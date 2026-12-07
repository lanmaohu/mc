import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test, { after, before } from 'node:test';
import { BoxGeometry, Group, Mesh, Scene, Texture, TextureLoader, Vector3 } from 'three';
import { createServer as createViteServer } from 'vite';

let vite;
let blocks;
let World;
let FeiyuNpc;
let findFeiyuPlacement;
let canGreetFeiyu;
const documentBeforeTests = globalThis.document;

before(async () => {
  vite = await createViteServer({
    configFile: false,
    server: { middlewareMode: true, hmr: { server: new EventEmitter() }, watch: null }
  });
  const loadTexture = TextureLoader.prototype.load;
  TextureLoader.prototype.load = () => new Texture();
  try {
    ({ blocks } = await vite.ssrLoadModule('/scripts/blocks.js'));
    ({ World } = await vite.ssrLoadModule('/scripts/world.js'));
    ({ FeiyuNpc, findFeiyuPlacement, canGreetFeiyu } = await vite.ssrLoadModule('/scripts/feiyuNpc.js'));
  } finally {
    TextureLoader.prototype.load = loadTexture;
  }
  globalThis.document = { addEventListener() {} };
});

after(async () => {
  if (documentBeforeTests === undefined) delete globalThis.document;
  else globalThis.document = documentBeforeTests;
  await vite?.close();
});

test('Feiyu uses the same ordered positions with streamed terrain and player edits', () => {
  const world = new World();
  assert.equal(world.getBlock(32, 16, 25), null);
  assert.deepEqual(findFeiyuPlacement(world), { x: 32, y: 16.5, z: 25 });

  world.addBlock(32, 17, 25, blocks.stone.id, false);
  assert.deepEqual(findFeiyuPlacement(world), { x: 26, y: 15.5, z: 32 });
  assert.equal(world.getTerrainBlockId(32, 17, 25), blocks.stone.id);

  world.removeBlock(26, 15, 32, false);
  assert.deepEqual(findFeiyuPlacement(world), { x: 38, y: 15.5, z: 32 });
  world.addBlock(38, 16, 32, blocks.stone.id, false);
  assert.equal(findFeiyuPlacement(world), null);

  world.removeBlock(32, 17, 25, false);
  assert.deepEqual(findFeiyuPlacement(world), { x: 32, y: 16.5, z: 25 });
});

test('Feiyu greets only nearby players who have a clear view', () => {
  const world = new World();
  const position = findFeiyuPlacement(world);
  const nearby = new Vector3(32, 17.8, 27.6);
  const tooFar = new Vector3(32, 17.8, 28.1);
  assert.equal(canGreetFeiyu(world, nearby, position), true);
  assert.equal(canGreetFeiyu(world, tooFar, position), false);

  world.addBlock(32, 18, 27, blocks.stone.id, false);
  assert.equal(canGreetFeiyu(world, nearby, position), false);
  world.removeBlock(32, 18, 27, false);
  assert.equal(canGreetFeiyu(world, nearby, position), true);
});

test('Feiyu waits for rendered ground and reuses one model across chunk rebuilds', async () => {
  const world = new World();
  world.asyncLoading = false;
  const scene = new Scene();
  const model = new Group();
  model.add(new Mesh(new BoxGeometry(0.65, 1.9, 0.65)));
  let loaded = 0;
  const npc = new FeiyuNpc(scene, world, {
    loadModel: async () => {
      loaded++;
      return { scene: model, animations: [] };
    }
  });
  const nearby = new Vector3(32, 17.8, 27.6);

  npc.update(0, nearby);
  assert.equal(npc.canGreetFrom(nearby), false);
  world.generateChunk(1, 0);
  npc.update(1, nearby);
  await new Promise((resolve) => setImmediate(resolve));
  npc.update(1, nearby);

  const root = scene.getObjectByName('FeiyuNpc');
  assert.ok(root.visible);
  assert.deepEqual(root.position.toArray(), [32, 16.5, 25]);
  assert.equal(npc.canGreetFrom(nearby), true);

  world.disposeChunks();
  npc.update(1, nearby);
  assert.equal(npc.canGreetFrom(nearby), false);
  world.generateChunk(1, 0);
  npc.update(1, nearby);
  assert.equal(scene.getObjectByName('FeiyuNpc'), root);
  assert.equal(npc.canGreetFrom(nearby), true);
  assert.equal(loaded, 1);
});
