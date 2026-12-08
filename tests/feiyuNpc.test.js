import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test, { after, before } from 'node:test';
import { BoxGeometry, Group, Mesh, PerspectiveCamera, Scene, Texture, TextureLoader, Vector3 } from 'three';
import { createServer as createViteServer } from 'vite';

let vite;
let blocks;
let World;
let FeiyuCompanions;
let findFeiyuSpawn;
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
    ({ FeiyuCompanions, findFeiyuSpawn } = await vite.ssrLoadModule('/scripts/feiyuNpc.js'));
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

function flatWorld() {
  const world = new World();
  Object.assign(world.params.terrain, { magnitude: 0, offset: 8, waterOffset: 0 });
  world.params.trees.frequency = 0;
  world.params.clouds.density = 0;
  return world;
}

function modelLoader() {
  const scene = new Group();
  const model = new Mesh(new BoxGeometry(0.9, 1.9, 0.9));
  model.position.y = 0.95;
  scene.add(model);
  return { scene, animations: [] };
}

const ownerKey = 'HYF';
const position = { x: 8, y: 8.5, z: 8 };
const snapshot = (...companions) => ({ ownerKey, personalScore: 300, companions });
const pet = (overrides = {}) => ({
  ownerKey, position, yaw: 0, hp: 100, mode: 'idle', battleEndsAt: 0, respawnAt: 0, ...overrides
});

test('summoning searches forward from the player on their own floor and rejects a wall or missing ground', () => {
  const world = flatWorld();
  const player = new Vector3(8, 10.25, 8);
  assert.deepEqual(findFeiyuSpawn(world, player, 1.75, 0), { x: 8, y: 8.5, z: 10.5 });
  for (let y = 9; y <= 11; y++) world.addBlock(8, y, 9, blocks.stone.id, false);
  assert.equal(findFeiyuSpawn(world, player, 1.75, 0), null);
  for (let y = 9; y <= 11; y++) world.removeBlock(8, y, 9, false);
  for (let z = 10; z <= 12; z++) world.removeBlock(8, 8, z, false);
  assert.equal(findFeiyuSpawn(world, player, 1.75, 0), null);
});

test('a single asset gives each owner a separate visible companion and reuses it after recall and chunk rebuild', async () => {
  const world = flatWorld();
  world.asyncLoading = false;
  const scene = new Scene();
  let loads = 0;
  const companions = new FeiyuCompanions(scene, world, { loadModel: async () => {
    loads++;
    return modelLoader();
  } });
  const guest = pet({ ownerKey: 'HB', position: { x: 10, y: 8.5, z: 8 } });
  assert.equal(scene.children.length, 0);
  companions.applySnapshot(snapshot(pet(), guest));
  await new Promise((resolve) => setImmediate(resolve));
  companions.update(0);
  assert.ok(scene.children.every((group) => !group.visible));

  world.generateChunk(0, 0);
  companions.update(0.1);
  const [ownGroup, guestGroup] = scene.children;
  assert.ok(ownGroup.visible && guestGroup.visible);
  assert.notEqual(ownGroup.children[0], guestGroup.children[0]);

  const recalled = pet({ position: { x: 11, y: 8.5, z: 12 }, hp: 65 });
  companions.applySnapshot(snapshot(recalled, guest));
  companions.update(0.1);
  assert.deepEqual(ownGroup.position.toArray(), [11, 8.5, 12]);
  assert.equal(companions.own.hp, 65);
  companions.applySnapshot(snapshot(pet({ hp: 0, respawnAt: Date.now() + 60_000 }), guest));
  companions.update(0.1);
  assert.ok(!ownGroup.visible && guestGroup.visible);
  world.disposeChunks();
  world.generateChunk(0, 0);
  companions.applySnapshot(snapshot(pet()));
  companions.update(0.1);
  assert.deepEqual(scene.children, [ownGroup]);
  assert.ok(ownGroup.visible);
  assert.equal(loads, 1);
});

test('an owner can aim at their own visible companion while walls and distance prevent interaction and shielding', async () => {
  const world = flatWorld();
  world.asyncLoading = false;
  world.generateChunk(0, 0);
  const scene = new Scene();
  const companions = new FeiyuCompanions(scene, world, { loadModel: async () => modelLoader() });
  companions.applySnapshot(snapshot(pet({ mode: 'defense' }), pet({ ownerKey: 'HB', position: { x: 12, y: 8.5, z: 8 } })));
  await new Promise((resolve) => setImmediate(resolve));
  companions.update(0.1);

  const eye = new Vector3(8, 10.25, 10.5);
  const camera = new PerspectiveCamera();
  camera.position.copy(eye);
  camera.lookAt(8, 9.8, 8);
  assert.ok(companions.canOpenFrom(camera, 4.5));
  camera.lookAt(12, 9.8, 8);
  assert.equal(companions.canOpenFrom(camera, 5), false);
  camera.lookAt(8, 9.8, 8);
  assert.equal(companions.canOpenFrom(camera, 1), false);
  assert.ok(companions.canGreetFrom(eye));

  const owner = { position: eye, height: 1.75 };
  assert.ok(companions.canGuard(owner, 'HYF'));
  assert.equal(companions.canGuard(owner, 'HB'), false);
  assert.equal(companions.canGuard({ ...owner, position: new Vector3(8, 10.25, 14) }, 'HYF'), false);
  for (let y = 9; y <= 11; y++) world.addBlock(8, y, 9, blocks.stone.id, false);
  assert.equal(companions.canGuard(owner, 'HYF'), false);
  assert.equal(companions.canGreetFrom(eye), false);
  assert.equal(companions.canOpenFrom(camera, 4.5), false);
});

test('battle Feiyu finds a reachable same-level target and attributes the hit to its owner', () => {
  const world = flatWorld();
  const companions = new FeiyuCompanions(new Scene(), world, { loadModel: async () => modelLoader() });
  companions.applySnapshot(snapshot(pet({ mode: 'battle', battleEndsAt: Date.now() + 60_000 })));
  const owner = { id: 'p_1', name: 'HYF', position: new Vector3(8, 10.25, 9), height: 1.75 };
  const enemy = { position: new Vector3(8, 8.5, 6), state: 'chase' };
  const upstairs = { position: new Vector3(8, 11.5, 5), state: 'chase' };
  const hits = [];
  const mobs = {
    mobs: [enemy, upstairs],
    attackWithCompanion: (mob, attacker, local, damage) => hits.push({ mob, attacker, damage })
  };
  companions.simulate(0.1, new Map([[ownerKey, owner]]), mobs, {});
  assert.deepEqual(hits, [{ mob: enemy, attacker: owner, damage: 15 }]);
  companions.simulate(0.1, new Map([[ownerKey, owner]]), mobs, {});
  assert.equal(hits.length, 1);
  assert.equal(companions.battleTargets()[0].id, ownerKey);
});
