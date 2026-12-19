import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test, { after, before } from 'node:test';
import { Scene, Texture, TextureLoader, Vector3 } from 'three';
import { createServer as createViteServer } from 'vite';

let vite;
let MobManager;
let World;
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
    ({ MobManager } = await vite.ssrLoadModule('/scripts/mobs/mobManager.js'));
    ({ World } = await vite.ssrLoadModule('/scripts/world.js'));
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

function makeFixture(centerX = 8) {
  const overrides = new Map();
  const world = {
    chunkSize: { height: 32 },
    params: { terrain: { waterOffset: 0 } },
    terrainRevision: 0,
    getTerrainBlockId: (x, y, z) => overrides.get([x, y, z].join(',')) ??
      (y <= 5 ? blocks.stone.id : blocks.empty.id),
    set(x, y, z, id) {
      overrides.set([x, y, z].join(','), id);
      this.terrainRevision++;
    }
  };
  for (let x = centerX - 4; x <= centerX + 4; x++) {
    for (let z = -4; z <= 4; z++) {
      for (let y = 6; y <= 9; y++) {
        if (Math.abs(x - centerX) === 4 || Math.abs(z) === 4 || y === 9) {
          world.set(x, y, z, blocks.stone.id);
        }
      }
    }
  }
  const player = { position: new Vector3(0, 7.25, 0), height: 1.75 };
  const manager = new MobManager(new Scene(), world);
  return { world, player, manager };
}

function advance(manager, player, dt, options = {}) {
  const { targetIndex = 0, xOffset = 8, zOffset = 0, castle, day = 1 } = options;
  const random = Math.random;
  const rolls = [targetIndex, 0, (xOffset + 22.5) / 45, (zOffset + 22.5) / 45];
  let index = 0;
  Math.random = () => rolls[index++] ?? 0.5;
  try {
    return manager.updateIndoorSpawning(dt, player, day, castle);
  } finally {
    Math.random = random;
  }
}

function finish(manager, player, options) {
  for (let count = 0; count < 50; count++) {
    const mob = advance(manager, player, 0, options);
    if (mob) return mob;
  }
  return null;
}

test('indoor attempts wait 12 seconds and leave a lived-in room alone', () => {
  const { manager, player } = makeFixture();
  assert.equal(advance(manager, player, 11.9), null);
  assert.equal(finish(manager, player), null);
  assert.equal(advance(manager, player, 0.2), null);
  const first = finish(manager, player);
  assert.ok(first);
  assert.equal(first.config.id, 'patrolZombie');
  assert.deepEqual(first.position.toArray(), [8, 5.5, 0]);

  // The existing enemy occupies the room even after leaving the candidate tile.
  first.position.z = 2;
  advance(manager, player, 12);
  assert.equal(finish(manager, player), null);
  assert.equal(manager.mobs.length, 1);

  manager.clearMobsNear(first.position, 1);
  advance(manager, player, 12);
  assert.ok(finish(manager, player));
  assert.equal(manager.mobs.length, 1);
});

test('a terrain change cancels an in-flight proof, and sealing again makes the room eligible', () => {
  const { world, player, manager } = makeFixture();
  assert.equal(advance(manager, player, 12), null);
  world.set(12, 7, 0, blocks.empty.id);
  assert.equal(finish(manager, player), null);
  advance(manager, player, 12);
  assert.equal(finish(manager, player), null);
  assert.equal(manager.mobs.length, 0);

  world.set(12, 7, 0, blocks.stone.id);
  advance(manager, player, 12);
  assert.ok(finish(manager, player));
});

test('placing a torch cancels an ongoing room check and removal restores later attempts', () => {
  const { world, player, manager } = makeFixture();
  assert.equal(advance(manager, player, 12), null);
  world.set(11, 8, 3, blocks.torch.id);
  assert.equal(finish(manager, player), null);
  assert.equal(advance(manager, player, 12), null);
  assert.equal(finish(manager, player), null);
  assert.equal(manager.mobs.length, 0);
  world.set(11, 8, 3, blocks.empty.id);
  assert.equal(advance(manager, player, 11), null);
  assert.equal(finish(manager, player), null);
  advance(manager, player, 1);
  const mob = finish(manager, player);
  assert.ok(mob);
  world.set(11, 8, 3, blocks.torch.id);
  advance(manager, player, 12);
  assert.equal(finish(manager, player), null);
  assert.deepEqual(manager.mobs, [mob]);
});

test('night waves avoid torch-lit rooms without blocking outdoor or explicit spawns', () => {
  const { world, player, manager } = makeFixture(14);
  const random = Math.random;
  Math.random = () => 0;
  try {
    world.set(17, 8, 3, blocks.torch.id);
    assert.equal(manager.spawnRandomMobNearPlayer(player), null);
    manager.spawnNightVanguard(player, 1);
    assert.equal(manager.mobs.length, 0);
    assert.ok(manager.spawnMobAtPosition('patrolZombie', new Vector3(14, 5.5, 0)));
    world.set(17, 8, 3, blocks.empty.id);
    assert.ok(manager.spawnRandomMobNearPlayer(player));
    world.set(19, 6, 0, blocks.torch.id);
    assert.ok(manager.spawnRandomMobNearPlayer(player, 1, 20, 21));
  } finally {
    Math.random = random;
  }
});

test('castle footprint, existing room cap and a second player exclude spawn points', () => {
  const { player, manager } = makeFixture();
  const castle = { generated: true, x: 8, z: 0, baseY: 5 };
  advance(manager, player, 12, { castle });
  assert.equal(finish(manager, player, { castle }), null);

  manager.remotePlayers = [{ playerId: 'close', targetPosition: new Vector3(8, 7.25, 4), height: 1.75 }];
  advance(manager, player, 12);
  assert.equal(finish(manager, player), null);

  manager.remotePlayers = [];
  for (let index = 0; index < 7; index++) {
    assert.ok(manager.spawnMobAtPosition('patrolZombie', new Vector3(30 + index, 5.5, 0)));
  }
  advance(manager, player, 12);
  assert.equal(finish(manager, player), null);
  assert.equal(manager.mobs.length, 7);
});

test('standing animals block an indoor landing, and inactive time does not accrue', () => {
  const { manager, player } = makeFixture();
  manager.applyAnimalSnapshot([{ id: 'cow', typeKey: 'cow', x: 8, y: 5.5, z: 0, hp: 10 }]);
  advance(manager, player, 12);
  assert.equal(finish(manager, player), null);
  manager.applyAnimalSnapshot([], { replace: true });

  advance(manager, player, 10);
  advance(manager, null, 30);
  advance(manager, player, 2);
  assert.equal(finish(manager, player), null);
  advance(manager, player, 10);
  assert.ok(finish(manager, player));
});

test('only authority can use a distant teammate as the target and handoff preserves the occupied room', () => {
  const { world, player, manager } = makeFixture(208);
  const guest = { playerId: 'guest', targetPosition: new Vector3(200, 7.25, 0), height: 1.75 };
  manager.remotePlayers = [guest];
  manager.isHost = false;
  const remoteOptions = { targetIndex: 0.75 };
  advance(manager, player, 24, remoteOptions);
  assert.equal(finish(manager, player, remoteOptions), null);

  manager.isHost = true;
  advance(manager, player, 12, remoteOptions);
  const first = finish(manager, player, remoteOptions);
  assert.ok(first);
  assert.deepEqual(first.position.toArray(), [208, 5.5, 0]);

  const next = new MobManager(new Scene(), world);
  next.isHost = false;
  next.applyMobsSync(manager.serializeMobs());
  next.isHost = true;
  const newPlayer = { position: guest.targetPosition, height: guest.height };
  advance(next, newPlayer, 12);
  assert.equal(finish(next, newPlayer), null);
  assert.deepEqual(next.serializeMobs().map(({ id }) => id), [first.mobId]);
});

test('world revisions include inner terrain edits, remote edits and regeneration', () => {
  const world = new World();
  world.drawDistance = 0;
  const initial = world.terrainRevision;
  world.addBlock(90, 20, 2, blocks.stone.id);
  assert.notEqual(world.terrainRevision, initial);
  const placed = world.terrainRevision;
  world.removeBlock(90, 20, 2, false);
  assert.notEqual(world.terrainRevision, placed);
  const removed = world.terrainRevision;
  world.generate();
  assert.notEqual(world.terrainRevision, removed);
});


test('the existing day, night, vanguard and manual monster entries retain their own rules', () => {
  const { player, manager } = makeFixture();
  player.camera = { getWorldDirection: (direction) => direction.set(-1, 0, 0) };
  manager.spawnTimer = 0;

  const random = Math.random;
  Math.random = () => 0;
  try {
    manager.update(0.01, player, { isNight: false, dayCount: 1 });
    assert.equal(manager.mobs.length, 0);

    manager.update(0.01, player, { isNight: true, dayCount: 1 });
    assert.equal(manager.mobs.length, 1);
    assert.equal(manager.mobs[0].config.id, 'patrolZombie');
    assert.equal(manager.mobs[0].position.y, 5.5);

    manager.spawnNightVanguard(player, 1);
    assert.equal(manager.mobs.length, 4);

    const manual = manager.spawnSpecificMob('boneArcher', player);
    assert.equal(manual.config.id, 'boneArcher');
    assert.deepEqual(manual.position.toArray(), [-7, 5.5, 0]);
    assert.equal(manager.mobs.length, 5);
  } finally {
    Math.random = random;
  }
});
