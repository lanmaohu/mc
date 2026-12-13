import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { EventEmitter } from 'node:events';
import test, { after, before } from 'node:test';
import { Scene, Texture, TextureLoader, Vector3 } from 'three';
import { createServer as createViteServer } from 'vite';
import { MOB_TYPES } from '../scripts/mobs/mobRegistry.js';
import { WEAPON_TIERS } from '../scripts/weaponTiers.js';

let vite;
let MobManager;
const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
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
  } finally {
    TextureLoader.prototype.load = loadTexture;
  }

  if (!originalCrypto) {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  }
  globalThis.document = {
    createElement: () => ({
      getContext: () => ({ clearRect() {}, fillRect() {}, strokeRect() {}, fillText() {} })
    })
  };
});

after(async () => {
  if (!originalCrypto) delete globalThis.crypto;
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
  await vite?.close();
});

const night = { isNight: true, dayCount: 1 };

function createManager() {
  const world = {
    chunkSize: { height: 32 },
    params: { terrain: { waterOffset: 0 } },
    ceiling: false,
    getTerrainBlockId: (_x, y) => y <= 5 || (world.ceiling && y === 7) ? 3 : 0
  };
  const manager = new MobManager(new Scene(), world);
  manager.spawnTimer = Infinity;
  return manager;
}

function makePlayer(x = 0, z = 0) {
  return {
    playerName: '房主',
    position: new Vector3(x, 7.25, z),
    height: 1.75,
    isDead: false,
    heal() {},
    takeDamage() {}
  };
}

test('the six monster tables expose the approved health, attacks and timings', () => {
  const expected = {
    patrolZombie: { maxHealth: 70, damage: 14, attackCooldown: 1.1 },
    boneArcher: { maxHealth: 58, damage: 13, attackCooldown: 2.1 },
    arrowWraith: { maxHealth: 72, damage: 5, attackCooldown: 2.0, volleySize: 3 },
    castleKing: { maxHealth: 360, damage: 26, attackCooldown: 1.4, frontalMeleeReduction: 0.20 },
    wingBomber: { maxHealth: 56, attackCooldown: 1.0, fuseSeconds: 3, triggerRange: 3,
      explosionRadius: 3.5, explosionDamage: 32 },
    ironWarden: { maxHealth: 150, damage: 24, attackCooldown: 1.5, frontalMeleeReduction: 0.25 }
  };

  for (const [id, fields] of Object.entries(expected)) {
    assert.equal(MOB_TYPES[id].id, id);
    for (const [field, value] of Object.entries(fields)) {
      assert.equal(MOB_TYPES[id][field], value, `${id}.${field}`);
    }
  }
  for (const id of ['patrolZombie', 'boneArcher', 'arrowWraith', 'wingBomber']) {
    assert.equal(Object.hasOwn(MOB_TYPES[id], 'frontalMeleeReduction'), false, id);
  }
});

test('three basic weapon hits defeat a full-health patrol zombie', () => {
  const manager = createManager();
  const player = makePlayer();
  const mob = manager.spawnMobAtPosition('patrolZombie', new Vector3(0, 5.5, 6));
  const hit = { mobId: mob.mobId, weapon: 'slot9', weaponTier: 0 };

  manager.applyClientMobDamage(hit, player);
  manager.applyClientMobDamage(hit, player);
  assert.equal(mob.hp, 10);
  manager.applyClientMobDamage(hit, player);
  assert.equal(mob.hp, 0);
  assert.equal(mob.state, 'dead');
  assert.equal(WEAPON_TIERS[0].damage, 30);
});

test('a tier-one direct hit cannot defeat the bone archer or wing bomber', () => {
  const manager = createManager();
  const player = makePlayer();
  for (const id of ['boneArcher', 'wingBomber']) {
    const mob = manager.spawnMobAtPosition(id, new Vector3(0, 5.5, 6));
    manager.applyClientMobDamage({ mobId: mob.mobId, weapon: 'slot9', weaponTier: 1 }, player);
    assert.ok(mob.hp > 0, id);
    assert.notEqual(mob.state, 'dead', id);
  }
});

test('one tier-three hit plus its full four-second burn exactly defeats the arrow wraith', () => {
  const manager = createManager();
  const player = makePlayer();
  const mob = manager.spawnMobAtPosition('arrowWraith', new Vector3(0, 5.5, 7));
  const hit = { mobId: mob.mobId, weapon: 'slot9', weaponTier: 3 };

  manager.applyClientMobDamage(hit, player);
  assert.equal(mob.hp, 20);
  manager.update(4, player, night);
  assert.equal(mob.hp, 0);
  assert.equal(mob.state, 'dead');
});

test('the arrow wraith fires three distinct five-point arrows from one two-second volley', () => {
  const manager = createManager();
  const mob = manager.spawnMobAtPosition('arrowWraith', new Vector3(0, 5.5, 0));
  const player = makePlayer(0, 8);
  const arrows = [];
  manager.onHostSpawnProjectile = (arrow) => arrows.push(arrow);
  mob.attackTimer = 0;

  manager.update(1 / 60, player, night);
  assert.deepEqual(arrows.map(({ arrowIndex }) => arrowIndex), [0, 1, 2]);
  assert.deepEqual(arrows.map(({ damage }) => damage), [5, 5, 5]);
  assert.equal(new Set(arrows.map(({ volleyId }) => volleyId)).size, 1);
  assert.equal(new Set(arrows.map(({ projectileId }) => projectileId)).size, 3);
  assert.equal(mob.attackTimer, MOB_TYPES.arrowWraith.attackCooldown);
});

test('the wing bomber keeps its three-second fuse and deals the new 32-point center blast', () => {
  // The ceiling keeps the flying bomber at the target's center as its fuse expires,
  // so this observes the configured maximum rather than an offset attenuated hit.
  const manager = createManager();
  const player = makePlayer();
  const mob = manager.spawnMobAtPosition('wingBomber', player.position.clone().setY(5.5));
  manager.world.ceiling = true;
  const hits = [];
  manager.onMonsterHit = (target, damage, _direction, _force, source) => {
    hits.push({ target, damage, source });
  };

  for (let frame = 0; frame < 299; frame++) manager.update(0.01, player, night);
  assert.equal(mob.exploded, false);
  assert.ok(mob.fuseTimer > 2.98 && mob.fuseTimer < 3);
  assert.deepEqual(hits, []);

  manager.remotePlayers = [
    { playerId: 'mid', distance: 2 },
    { playerId: 'out', distance: 4 }
  ].map(({ playerId, distance }) => {
    const position = mob.position.clone().add(new Vector3(distance, mob.height * 0.5 + 0.875, 0));
    return { playerId, position, targetPosition: position, height: 1.75 };
  });
  manager.update(0.02, player, night);
  assert.equal(mob.exploded, true);
  assert.equal(mob.state, 'dead');
  assert.deepEqual(hits.map(({ target, damage }) => [target.id, damage]), [['local', 32], ['mid', 17]]);
  assert.equal(hits[0].source, MOB_TYPES.wingBomber.name);
});

test('getting out of the trigger radius clears a lit wing bomber fuse', () => {
  const manager = createManager();
  const player = makePlayer();
  const mob = manager.spawnMobAtPosition('wingBomber', new Vector3(0, 5.5, 0));
  for (let frame = 0; frame < 60; frame++) manager.update(1 / 60, player, night);
  assert.ok(mob.fuseTimer > 0.9);
  player.position.x = 10;
  manager.update(1 / 60, player, night);
  assert.equal(mob.fuseTimer, 0);
  assert.equal(mob.exploded, false);
});
