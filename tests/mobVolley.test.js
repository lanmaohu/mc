import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { EventEmitter } from 'node:events';
import test, { after, before } from 'node:test';
import { Matrix4, Scene, Texture, TextureLoader, Vector3 } from 'three';
import { createServer as createViteServer } from 'vite';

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
  if (!originalCrypto) Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto });
  globalThis.document = {
    createElement: () => ({ getContext: () => ({ clearRect() {}, fillRect() {}, strokeRect() {}, fillText() {} }) })
  };
});

after(async () => {
  if (!originalCrypto) delete globalThis.crypto;
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
  await vite?.close();
});

const day = { isNight: false };
const night = { isNight: true, dayCount: 1 };

function createManager({ wall = false } = {}) {
  const world = {
    chunkSize: { height: 32 },
    params: { terrain: { waterOffset: 0 } },
    getTerrainBlockId: (x, y, z) => y <= 5 || (wall && x === 3 && y === 7 && z === 0) ? 3 : 0
  };
  return new MobManager(new Scene(), world);
}

function makePlayer(x, z) {
  return { position: new Vector3(x, 7.25, z), height: 1.75, radius: 0.5, isDead: false };
}

function fireArrow(manager) {
  manager.spawnProjectile({
    origin: new Vector3(0, 7, 0), direction: new Vector3(1, 0, 0),
    speed: 90, damage: 10, knockbackForce: 5.5, ownerName: '暗影骨弓手'
  });
}

test('the ground wraith has eight moving orbit arrows and shoots three independent five-point arrows', () => {
  const host = createManager();
  const mob = host.spawnMobAtPosition('arrowWraith', new Vector3(0, 5.5, 0));
  const player = makePlayer(0, 8);
  const orbit = mob.getObjectByName('FloatingArrows');
  assert.equal(orbit.count, 8);
  assert.equal(mob.leftArmPivot, undefined);
  assert.equal(mob.rightArmPivot, undefined);
  const start = new Matrix4();
  orbit.getMatrixAt(0, start);

  const arrows = [];
  const hits = [];
  host.onHostSpawnProjectile = (arrow) => arrows.push(arrow);
  host.onMonsterHit = (target, damage, _dir, _force, _name, meta) => hits.push({ id: target.id, damage, ...meta });
  mob.attackTimer = 0;
  for (let frame = 0; frame < 60; frame++) host.update(1 / 60, player, night);

  const current = new Matrix4();
  orbit.getMatrixAt(0, current);
  assert.equal(start.equals(current), false);
  assert.equal(mob.position.y, 5.5);
  assert.deepEqual(arrows.map(({ arrowIndex }) => arrowIndex), [0, 1, 2]);
  assert.equal(new Set(arrows.map(({ projectileId }) => projectileId)).size, 3);
  assert.equal(new Set(arrows.map(({ volleyId }) => volleyId)).size, 1);
  assert.deepEqual(hits.sort((left, right) => left.arrowIndex - right.arrowIndex), [0, 1, 2].map((arrowIndex) => ({
    id: 'local', damage: 5, volleyId: arrows[0].volleyId, arrowIndex
  })));
});

test('a fast ordinary arrow stops at the first solid block before a player', () => {
  const host = createManager({ wall: true });
  const hits = [];
  const removed = [];
  host.onMonsterHit = (...hit) => hits.push(hit);
  host.onHostRemoveProjectile = (id) => removed.push(id);
  fireArrow(host);
  host.update(0.1, makePlayer(6, 0), day);
  assert.equal(hits.length, 0);
  assert.equal(host.projectiles.length, 0);
  assert.equal(removed.length, 1);
});

test('the host reports a swept ordinary arrow hit to the remote teammate it reaches first', () => {
  const host = createManager();
  const teammate = makePlayer(4, 0);
  host.remotePlayers = [{
    ...teammate, playerId: 'teammate', targetPosition: teammate.position,
    position: teammate.position.clone().setY(5.5)
  }];
  const hits = [];
  host.onHostHitRemotePlayer = (id, damage, _dir, _force, _name, hitMeta) => hits.push({ id, damage, hitMeta });
  fireArrow(host);
  host.update(0.1, makePlayer(6, 0), day);
  assert.deepEqual(hits, [{ id: 'teammate', damage: 10, hitMeta: undefined }]);
  assert.equal(host.projectiles.length, 0);
});

test('the host hits the closest companion and a promoted replica never repeats that hit', () => {
  const host = createManager();
  const guest = createManager();
  guest.isHost = false;
  const player = makePlayer(6, 0);
  let hitTarget;
  const companion = { ...makePlayer(3, 0), id: 'pet', isCompanion: true };
  host.getCompanionTargets = () => [companion];
  host.onMonsterHit = (target) => { hitTarget = target; };
  guest.onMonsterHit = () => assert.fail('replicas cannot apply projectile damage');
  host.onHostSpawnProjectile = (arrow) => guest.spawnProjectile({ ...arrow, fromNetwork: true });
  fireArrow(host);
  host.update(0.1, player, day);
  assert.equal(hitTarget, companion);
  assert.equal(guest.projectiles.length, 1);

  guest.isHost = true;
  guest.update(0.1, player, day);
  assert.equal(guest.projectiles.length, 1);
  guest.removeRemoteProjectile(guest.projectiles[0].id);
  assert.equal(guest.projectiles.length, 0);
});

test('a companion kill credits its owner through the existing kill pipeline', () => {
  const host = createManager();
  const mob = host.spawnMobAtPosition('patrolZombie', new Vector3(0, 5.5, 0));
  const owner = { id: 'remote-owner', name: '队友', position: new Vector3(1, 5.5, 0) };
  let credit;
  host.onHostMobKilled = (_mob, name, id) => { credit = { name, id }; };
  let healed = 0;
  const player = { heal: (amount) => { healed += amount; } };
  assert.equal(host.attackWithCompanion(mob, owner, player, 70), true);
  assert.equal(host.attackWithCompanion(mob, owner, player, 70), false);
  assert.deepEqual(credit, { name: owner.name, id: owner.id });
  assert.equal(host.kills, 1);
  assert.equal(host.score, 30);
  assert.equal(healed, 6);
});

test('volley arrows can miss independently, and a wall stops the arrow on the target line', () => {
  for (const [cover, playerZ, expected] of [[false, 0, [1]], [true, 0, []], [false, 3, []]]) {
    const host = createManager({ wall: cover });
    const hits = [];
    host.onMonsterHit = (_target, damage, _dir, _force, _name, meta) => {
      assert.equal(damage, 5);
      hits.push(meta.arrowIndex);
    };
    host.spawnVolley([-1.25, 0, 1.25].map((z) => ({
      origin: new Vector3(0, 7, z), direction: new Vector3(1, 0, 0),
      speed: 90, damage: 5, knockbackForce: 3.5, ownerName: '悬箭亡灵'
    })));
    host.update(0.1, makePlayer(6, playerZ), day);
    assert.deepEqual(hits, expected);
  }
});
