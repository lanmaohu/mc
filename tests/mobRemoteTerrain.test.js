import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test, { after, before } from 'node:test';
import { Texture, TextureLoader, Vector3 } from 'three';
import { createServer as createViteServer } from 'vite';
import { MOB_TYPES } from '../scripts/mobs/mobRegistry.js';

let vite;
let World;
let VoxelMob;
let blocks;
const originalDocument = globalThis.document;

before(async () => {
  vite = await createViteServer({
    configFile: false,
    server: { middlewareMode: true, hmr: { server: new EventEmitter() }, watch: null }
  });
  const loadTexture = TextureLoader.prototype.load;
  TextureLoader.prototype.load = () => new Texture();
  try {
    ({ World } = await vite.ssrLoadModule('/scripts/world.js'));
    ({ VoxelMob } = await vite.ssrLoadModule('/scripts/mobs/voxelMob.js'));
    ({ blocks } = await vite.ssrLoadModule('/scripts/blocks.js'));
  } finally {
    TextureLoader.prototype.load = loadTexture;
  }
  globalThis.document = {
    addEventListener() {},
    createElement: () => ({
      getContext: () => ({ clearRect() {}, fillRect() {}, strokeRect() {}, fillText() {} })
    })
  };
});

after(async () => {
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
  await vite?.close();
});

const feetY = 5.5;
const playerHeight = 1.75;
const host = { id: 'host', position: new Vector3(0, feetY + playerHeight, 16), height: playerHeight };
const guest = {
  id: 'guest',
  isRemote: true,
  position: new Vector3(206, feetY + playerHeight, 16),
  height: playerHeight
};

function makeFlatWorld() {
  const world = new World();
  Object.assign(world.params.terrain, { magnitude: 0, offset: 5, waterOffset: 0 });
  world.params.trees.frequency = 0;
  world.params.clouds.density = 0;
  return world;
}

test('a zombie beyond the host draw distance pursues and attacks the guest while respecting edited terrain', () => {
  const world = makeFlatWorld();
  const spawn = new Vector3(200, feetY, 16);
  const wallX = 203;
  const remoteHits = [];
  const callbacks = { getTargets: () => [host, guest], onHitRemotePlayer: (id) => remoteHits.push(id) };

  // Prime the procedural terrain cache before writing the wall into the unrendered chunk.
  assert.notEqual(world.getTerrainBlockId(spawn.x, 5, spawn.z), blocks.empty.id);
  for (let y = 6; y <= 10; y++) world.addBlock(wallX, y, spawn.z, blocks.stone.id, false);

  const zombie = new VoxelMob(MOB_TYPES.patrolZombie, spawn);
  for (let frame = 0; frame < 120; frame++) zombie.update(1 / 60, host, world, { isNight: true }, callbacks);

  assert.equal(zombie.state, 'chase');
  assert.ok(zombie.position.x > spawn.x + 1);
  assert.ok(zombie.position.x + zombie.radius <= wallX - 0.5);
  assert.equal(zombie.position.y, feetY);
  assert.deepEqual(remoteHits, []);

  for (let y = 6; y <= 10; y++) world.removeBlock(wallX, y, spawn.z, false);
  for (let frame = 0; frame < 60; frame++) zombie.update(1 / 60, host, world, { isNight: true }, callbacks);

  assert.ok(zombie.position.x > wallX + 0.5);
  assert.deepEqual(remoteHits, [guest.id]);
  assert.equal(world.getBlock(spawn.x, 5, spawn.z), null);
  assert.equal(world.children.length, 0);
});

test('sunlight and movement match when the same terrain is rendered and unrendered', () => {
  const remoteWorld = makeFlatWorld();
  const renderedWorld = makeFlatWorld();
  const spawn = new Vector3(200, feetY, 16);
  for (const world of [remoteWorld, renderedWorld]) {
    for (let x = 200; x <= 201; x++) world.addBlock(x, 10, spawn.z, blocks.stone.id, false);
  }
  renderedWorld.asyncLoading = false;
  const { chunk } = renderedWorld.worldToChunkCoords(spawn.x, 5, spawn.z);
  renderedWorld.generateChunk(chunk.x, chunk.z);
  assert.ok(renderedWorld.getBlock(spawn.x, 5, spawn.z));
  assert.equal(remoteWorld.getBlock(spawn.x, 5, spawn.z), null);

  const renderedZombie = new VoxelMob(MOB_TYPES.patrolZombie, spawn);
  const remoteZombie = new VoxelMob(MOB_TYPES.patrolZombie, spawn);
  const callbacks = { getTargets: () => [host, guest] };
  const daylight = { isNight: false };
  for (let frame = 0; frame < 22; frame++) {
    renderedZombie.update(1 / 60, host, renderedWorld, daylight, callbacks);
    remoteZombie.update(1 / 60, host, remoteWorld, daylight, callbacks);
  }
  assert.equal(remoteZombie.hp, MOB_TYPES.patrolZombie.maxHealth);

  for (let frame = 0; frame < 45; frame++) {
    renderedZombie.update(1 / 60, host, renderedWorld, daylight, callbacks);
    remoteZombie.update(1 / 60, host, remoteWorld, daylight, callbacks);
  }
  assert.ok(remoteZombie.hp < MOB_TYPES.patrolZombie.maxHealth);
  assert.equal(remoteZombie.hp, renderedZombie.hp);
  assert.deepEqual(remoteZombie.position.toArray(), renderedZombie.position.toArray());
});

function updateMobForOneSecond(mob, world, isNight) {
  const particles = [];
  const callbacks = {
    getTargets: () => [],
    spawnParticles: (_position, color) => particles.push(color)
  };
  for (let frame = 0; frame < 60; frame++) mob.update(1 / 60, host, world, { isNight }, callbacks);
  return particles;
}

test('every monster loses twelve health per second in open daylight and stops burning at night', () => {
  const world = makeFlatWorld();
  const spawn = new Vector3(200, feetY, 16);

  for (const config of Object.values(MOB_TYPES)) {
    const mob = new VoxelMob(config, spawn);
    assert.ok(updateMobForOneSecond(mob, world, false).includes(0xff7722), config.name);
    assert.ok(Math.abs(mob.hp - (config.maxHealth - 12)) < 1e-9, config.name);
    if (config.id === 'wingBomber') {
      assert.ok(mob.position.y > feetY + 0.2);
      assert.equal(mob.onGround, false);
    }

    const daytimeHealth = mob.hp;
    assert.deepEqual(updateMobForOneSecond(mob, world, true), [], config.name);
    assert.equal(mob.hp, daytimeHealth, config.name);
    mob.dispose();
  }
});

test('stone roofs, leaves and open doors all shade monsters from sunlight', () => {
  const spawn = new Vector3(200, feetY, 16);

  for (const roof of [blocks.stone, blocks.leaves, blocks.doorOpen]) {
    const world = makeFlatWorld();
    for (let x = 197; x <= 203; x++) {
      for (let z = 13; z <= 19; z++) world.addBlock(x, 11, z, roof.id, false);
    }

    for (const config of Object.values(MOB_TYPES)) {
      const mob = new VoxelMob(config, spawn);
      const label = `${config.name} under ${roof.name}`;
      assert.deepEqual(updateMobForOneSecond(mob, world, false), [], label);
      assert.equal(mob.hp, config.maxHealth, label);
      mob.dispose();
    }
  }
});

test('large castle king waits at its center, fights in the chamber and never follows players outside', () => {
  const world = makeFlatWorld();
  const site = { x: 200, baseY: 5, z: 16 };
  const post = new Vector3(site.x, feetY, site.z);
  const king = new VoxelMob(MOB_TYPES.largeCastleKing, post);
  king.throneSite = site;
  const visitor = { ...guest, position: new Vector3(site.x, feetY + playerHeight, site.z + 8) };
  const hits = [];
  const callbacks = { getTargets: () => [visitor], onHitTarget: (target) => hits.push(target.id) };
  const step = frames => {
    for (let i = 0; i < frames; i++) king.update(1 / 60, host, world, { isNight: true }, callbacks);
  };
  step(120);
  assert.deepEqual(king.position.toArray(), post.toArray());
  assert.equal(hits.length, 0);
  visitor.position.z = site.z + 1;
  step(85);
  assert.equal(king.state, 'chase');
  assert.ok(hits.length > 0);
  king.position.z = site.z + 5;
  visitor.position.z = site.z + 5;
  const hitsBeforeLeaving = hits.length;
  step(90);
  assert.deepEqual(king.position.toArray(), post.toArray());
  assert.equal(hits.length, hitsBeforeLeaving);
  king.dispose();
});
