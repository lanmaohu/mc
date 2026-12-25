import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { Group, PerspectiveCamera, Scene, Texture, TextureLoader, Vector3 } from 'three';
import { createServer as createViteServer } from 'vite';
import { readWeaponTier, WEAPON_TIERS } from '../scripts/weaponTiers.js';

async function loadMobManager(t) {
  const vite = await createViteServer({
    configFile: false,
    // Avoid a system DNS lookup for localhost on every isolated Vite startup.
    server: { host: '127.0.0.1', middlewareMode: true, hmr: { server: new EventEmitter() }, watch: null }
  });
  t.after(() => vite.close());

  const load = TextureLoader.prototype.load;
  TextureLoader.prototype.load = () => new Texture();
  let MobManager;
  try {
    ({ MobManager } = await vite.ssrLoadModule('/scripts/mobs/mobManager.js'));
  } finally {
    TextureLoader.prototype.load = load;
  }

  const globals = {
    crypto: webcrypto,
    document: {
      createElement: () => ({ getContext: () => ({ clearRect() {}, fillRect() {}, strokeRect() {}, fillText() {} }) })
    }
  };
  for (const [name, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else delete globalThis[name];
    });
  }
  return MobManager;
}

test('host handoff keeps existing monsters and routes damage to the newly spawned monster', async (t) => {
  const MobManager = await loadMobManager(t);
  const world = { chunkSize: { height: 32 }, getTerrainBlockId: (_x, y) => y <= 5 ? 3 : 0 };
  const originalHost = new MobManager(new Scene(), world);
  const nextHost = new MobManager(new Scene(), world);
  const teammate = new MobManager(new Scene(), world);
  nextHost.isHost = false;
  teammate.isHost = false;

  const original = originalHost.spawnMobAtPosition('patrolZombie', new Vector3(1, 5.5, 0));
  const originalSnapshot = originalHost.serializeMobs();
  nextHost.applyMobsSync(originalSnapshot);
  teammate.applyMobsSync(originalSnapshot);

  nextHost.isHost = true;
  const fresh = nextHost.spawnMobAtPosition('patrolZombie', new Vector3(4, 5.5, 0));
  assert.notEqual(fresh.mobId, original.mobId);
  teammate.applyMobsSync(nextHost.serializeMobs());
  assert.deepEqual(teammate.mobs.map((mob) => mob.mobId), [original.mobId, fresh.mobId]);

  const originalHp = original.hp;
  const freshHp = fresh.hp;
  teammate.onClientHitMob = (hit) => nextHost.applyClientMobDamage(hit);
  const target = teammate.mobs[1];
  const blastCenter = target.position.clone().add(new Vector3(0, target.height * 0.5, 0));
  teammate.applyExplosionDamage(blastCenter, 1, 20);
  teammate.applyMobsSync(nextHost.serializeMobs());
  assert.equal(teammate.mobs[0].hp, originalHp);
  assert.equal(teammate.mobs[1].hp, freshHp - 20);
});

test('host handoff preserves legacy string and numeric identities', async (t) => {
  const MobManager = await loadMobManager(t);
  const host = new MobManager(new Scene(), {});
  host.isHost = false;
  const firstMob = { typeKey: 'patrolZombie', x: 1, y: 5.5, z: 0, hp: 60, yaw: 0, state: 'patrol' };
  host.applyMobsSync([{ ...firstMob, id: 'mob_1' }, { ...firstMob, x: 4, id: 0 }]);
  host.isHost = true;

  host.applyClientMobDamage({ mobId: 0, damage: 8 });
  assert.deepEqual(host.serializeMobs().map(({ id, hp }) => [id, hp]), [['mob_1', 60], [0, 52]]);
});

function createWeaponFixture(MobManager) {
  const world = Object.assign(new Group(), {
    chunkSize: { height: 32 },
    params: { terrain: { waterOffset: 0 } },
    getTerrainBlockId: (_x, y) => y <= 5 ? 3 : 0
  });
  const scene = new Scene();
  const manager = new MobManager(scene, world);
  manager.spawnTimer = Infinity;
  const player = {
    playerName: '房主', height: 1.75,
    position: new Vector3(0, 7.25, 3), camera: new PerspectiveCamera(),
    takeDamage() {}, heal() {}
  };
  return { manager, player, scene };
}

const night = { isNight: true, dayCount: 1 };

test('legacy awakened weapons are tier one and tier two launches a monster', async (t) => {
  assert.equal(readWeaponTier({ isWeaponAwakened: true }), 1);
  assert.equal(readWeaponTier({ weaponTier: 0, isWeaponAwakened: true }), 0);

  const MobManager = await loadMobManager(t);
  const { manager, player } = createWeaponFixture(MobManager);
  const first = manager.spawnMobAtPosition('patrolZombie', new Vector3(0, 5.5, 6));
  const second = manager.spawnMobAtPosition('patrolZombie', new Vector3(4, 5.5, 6));
  for (const [mob, weaponTier] of [[first, 1], [second, 2]]) {
    manager.applyClientMobDamage({
      mobId: mob.mobId, weapon: 'slot9', weaponTier, damage: 999, knockback: 999, knockX: 1
    }, player);
    assert.equal(mob.hp, 18);
    assert.equal(mob.weaponBurn, null);
  }
  manager.update(0.1, player, night);
  assert.equal(first.position.y, 5.5);
  assert.ok(second.position.y > 5.5);
  assert.ok(second.position.x > 4.5);

  const oldFlyingHit = manager.spawnMobAtPosition('wingBomber', new Vector3(0, 5.5, 0));
  const tierTwoFlyingHit = manager.spawnMobAtPosition('wingBomber', oldFlyingHit.position);
  const { knockback, lift } = WEAPON_TIERS[2];
  const direction = new Vector3(1, 0, 0);
  oldFlyingHit.takeDamage(1, direction, knockback);
  tierTwoFlyingHit.takeDamage(1, direction, knockback, lift);
  manager.update(0.1, player, night);
  assert.ok(tierTwoFlyingHit.position.y > oldFlyingHit.position.y + 0.4);
});

test('monsters stop chasing concealed local and remote players and reacquire visible ones', async t => {
  const MobManager = await loadMobManager(t);
  const { manager, player } = createWeaponFixture(MobManager);
  const mob = manager.spawnMobAtPosition('patrolZombie', new Vector3(0, 5.5, 7));
  const tick = () => { manager.update(0.05, player, night); return mob.state; };
  assert.equal(tick(), 'chase');
  player.potions = { active: key => key === 'invisibilityPotion' };
  assert.equal(tick(), 'patrol');
  const remote = { playerId: 'guest', height: 1.75, position: new Vector3(3, 5.5, 7),
    targetPosition: new Vector3(3, 7.25, 7), isInvisible: true };
  manager.remotePlayers = [remote];
  assert.equal(tick(), 'patrol');
  remote.isInvisible = false;
  assert.equal(tick(), 'chase');
  remote.isInvisible = true;
  assert.equal(tick(), 'patrol');
  player.potions = null;
  assert.equal(tick(), 'chase');
});

test('attack potion boosts direct melee and arrow damage once without increasing burn or blast damage', async t => {
  const MobManager = await loadMobManager(t);
  const { manager, player, scene } = createWeaponFixture(MobManager);
  const mob = manager.spawnMobAtPosition('castleKing', new Vector3(0, 5.5, 6));
  player.potions = { active: () => true };
  player.camera.position.copy(player.position);
  player.camera.lookAt(mob.position.clone().add(new Vector3(0, 1.25, 0)));
  player.camera.updateMatrixWorld();
  scene.updateMatrixWorld(true);
  const hp = mob.hp;
  assert.ok(manager.tryPlayerAttack(player, { ...WEAPON_TIERS[0], weaponTier: 0 }).hit);
  assert.equal(mob.hp, hp - 36);
  const hit = { mobId: mob.mobId, attackBoosted: true };
  manager.applyClientMobDamage({ ...hit, weapon: 'slot9', weaponTier: 1 }, player);
  assert.equal(mob.hp, hp - 36 - 62);
  manager.applyClientMobDamage({ ...hit, weapon: 'bow', bowTier: 3 }, player);
  assert.equal(mob.hp, hp - 36 - 62 - 38);
  manager.update(1, player, night);
  assert.equal(mob.hp, hp - 36 - 62 - 38 - 5);
  const center = mob.position.clone().add(new Vector3(0, mob.height / 2, 0));
  manager.applyExplosionDamage(center, 5.5, 50, player);
  assert.equal(mob.hp, hp - 36 - 62 - 38 - 5 - 50);
});

test('bow damage uses the shot tier and only the final bow ignites monsters', async t => {
  const MobManager = await loadMobManager(t);
  const { manager, player } = createWeaponFixture(MobManager);
  for (const [bowTier, damage] of [20, 24, 28, 32].entries()) {
    const mob = manager.spawnMobAtPosition('castleKing', new Vector3(6, 5.5, 9));
    const hp = mob.hp;
    manager.applyClientMobDamage({ mobId: mob.mobId, weapon: 'bow', bowTier }, player);
    assert.equal(mob.hp, hp - damage);
    assert.equal(Boolean(mob.weaponBurn), bowTier === 3);
    if (bowTier === 3) {
      for (let tick = 1; tick <= 4; tick++) {
        manager.update(1, player, night);
        assert.equal(mob.hp, hp - damage - 5 * tick);
      }
    }
  }
});

test('tier three ignites for four five-point ticks and refreshing it preserves the next tick', async (t) => {
  const MobManager = await loadMobManager(t);
  const { manager, player } = createWeaponFixture(MobManager);
  const mob = manager.spawnMobAtPosition('castleKing', new Vector3(6, 5.5, 9));
  const hit = { mobId: mob.mobId, weapon: 'slot9', weaponTier: 3 };
  manager.applyClientMobDamage(hit, player);
  assert.equal(mob.hp, 308);
  manager.update(0.6, player, night);
  assert.equal(mob.hp, 308);
  manager.applyClientMobDamage(hit, player);
  assert.equal(mob.hp, 256);
  manager.update(0.4, player, night);
  assert.equal(mob.hp, 251);

  for (const hp of [246, 241, 236]) {
    manager.update(1, player, night);
    assert.equal(mob.hp, hp);
  }
  manager.update(1, player, night);
  assert.equal(mob.hp, 236);
  assert.equal(mob.weaponBurn, null);
});

test('a guest shows tier three fire and a promoted guest credits the original hitter once', async (t) => {
  const MobManager = await loadMobManager(t);
  const { manager: original, player, scene } = createWeaponFixture(MobManager);
  const { manager: successor, scene: successorScene } = createWeaponFixture(MobManager);
  const mob = original.spawnMobAtPosition('patrolZombie', new Vector3(0, 5.5, 0), { health: 60 });
  successor.isHost = false;
  original.getLocalAttackerIdentity = () => ({
    attackerId: 'old-socket', attackerName: '房主', attackerProfileKey: 'old-profile'
  });
  player.camera.position.copy(player.position);
  player.camera.lookAt(mob.position.clone().add(new Vector3(0, 1.25, 0)));
  player.camera.updateMatrixWorld();
  scene.updateMatrixWorld(true);
  const weaponStats = { ...WEAPON_TIERS[3], awakened: true, weaponTier: 3 };

  successor.applyMobsSync(original.serializeMobs());
  successorScene.updateMatrixWorld(true);
  const requests = [];
  successor.onClientHitMob = (hit) => requests.push(hit);
  assert.equal(successor.tryPlayerAttack(player, weaponStats).hit, true);
  assert.equal(successor.mobs[0].hp, 60);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].weapon, 'slot9');
  assert.equal(Object.hasOwn(requests[0], 'weaponTier'), false);

  assert.equal(original.tryPlayerAttack(player, weaponStats).hit, true);
  assert.equal(mob.hp, 8);
  for (let frame = 0; frame < 10; frame++) original.update(0.1, player, night);
  assert.equal(mob.hp, 3);

  successor.applyMobsSync(original.serializeMobs());
  const visuals = [];
  successor.spawnParticles = (_origin, color) => visuals.push(color);
  successor.update(0.3, player, night);
  assert.ok(visuals.includes(0xff7722));
  assert.equal(successor.mobs[0].hp, 3);

  const kills = [];
  successor.onHostMobKilled = (target, name, id, profile) => kills.push([target.mobId, name, id, profile]);
  successor.isHost = true;
  successor.update(1, player, night);
  successor.update(0.5, player, night);
  assert.deepEqual(kills, [[mob.mobId, '房主', 'old-socket', 'old-profile']]);
  assert.equal(successor.score, 30);
});

test('the host records landed pickaxe and weapon burn contributions, with no zero damage or follower credit', async (t) => {
  const MobManager = await loadMobManager(t);
  const { manager, player } = createWeaponFixture(MobManager);
  const mob = manager.spawnMobAtPosition('castleKing', new Vector3(6, 5.5, 9));
  const observed = [];
  manager.onHostAssistHit = (target, key, source) => observed.push([target.mobId, key, source]);
  const pickaxe = { mobId: mob.mobId, attackerProfileKey: 'PICK', assistSource: 'slot0' };
  manager.applyClientMobDamage({ ...pickaxe, damage: 0 }, player);
  manager.applyClientMobDamage({ ...pickaxe, damage: 15 }, player);
  manager.attackWithCompanion(mob, { id: 'COMPANION' }, player);
  manager.attackWithFist(mob, player, { ownerKey: 'FIST', claimId: 'claim' });
  manager.applyClientMobDamage({
    mobId: mob.mobId, attackerProfileKey: 'FIRE', weapon: 'slot9', weaponTier: 3, assistSource: 'slot9'
  }, player);
  manager.update(1, player, night);

  assert.deepEqual(observed, [
    [mob.mobId, 'PICK', 'slot0'],
    [mob.mobId, 'FIRE', 'slot9'],
    [mob.mobId, 'FIRE', 'burn']
  ]);
});

function swingAt(manager, player, scene, mob, position, stats) {
  player.position.copy(position);
  player.camera.position.copy(position);
  player.camera.lookAt(mob.position.clone().add(new Vector3(0, 1.25, 0)));
  player.camera.updateMatrixWorld();
  scene.updateMatrixWorld(true);
  const before = mob.hp;
  assert.equal(manager.tryPlayerAttack(player, stats).hit, true);
  return before - mob.hp;
}

test('both shields reduce front and sixty-degree melee hits, including the pickaxe', async (t) => {
  const MobManager = await loadMobManager(t);
  const { manager, player, scene } = createWeaponFixture(MobManager);
  const weapon = { ...WEAPON_TIERS[1], weaponTier: 1 };
  for (const [type, frontDamage, pickDamage] of [['ironWarden', 39, 11], ['castleKing', 42, 12]]) {
    for (const [degrees, expected] of [[0, frontDamage], [-60, frontDamage], [60, frontDamage],
      [-61, 52], [61, 52], [180, 52]]) {
      const mob = manager.spawnMobAtPosition(type, new Vector3(0, 5.5, 0));
      const angle = degrees * Math.PI / 180;
      const position = new Vector3(3 * Math.sin(angle), 7.25, 3 * Math.cos(angle));
      assert.equal(swingAt(manager, player, scene, mob, position, weapon), expected, type + ' ' + degrees);
      manager.clearAllMobs();
    }
    const mob = manager.spawnMobAtPosition(type, new Vector3(0, 5.5, 0));
    player.activeSlot = 0;
    assert.equal(swingAt(manager, player, scene, mob, new Vector3(0, 7.25, 3),
      { damage: 15, reach: 4.5, knockback: 0 }), pickDamage);
    manager.clearAllMobs();
  }
  const patrol = manager.spawnMobAtPosition('patrolZombie', new Vector3(0, 5.5, 0));
  assert.equal(swingAt(manager, player, scene, patrol, new Vector3(0, 7.25, 3), weapon), 52);
});

test('guest hits use the latest synchronized position, and a promoted host adopts the latest shield facing', async (t) => {
  const MobManager = await loadMobManager(t);
  const { manager, player } = createWeaponFixture(MobManager);
  const { manager: next } = createWeaponFixture(MobManager);
  const mob = manager.spawnMobAtPosition('castleKing', new Vector3(0, 5.5, 0));
  const guest = {
    playerId: 'guest', position: new Vector3(0, 5.5, -3),
    targetPos: new Vector3(0, 5.5, 3)
  };
  manager.remotePlayers = next.remotePlayers = [guest];
  const hit = { mobId: mob.mobId, attackerId: 'guest', weapon: 'slot9', weaponTier: 1, knockZ: 1 };
  manager.applyClientMobDamage(hit, player);
  assert.equal(mob.hp, 318);
  guest.targetPos.z = -3;
  manager.applyClientMobDamage(hit, player);
  assert.equal(mob.hp, 266);
  guest.targetPos.z = 3;
  manager.applyClientMobDamage({ mobId: mob.mobId, attackerId: 'guest', assistSource: 'slot0', damage: 15 }, player);
  assert.equal(mob.hp, 254);

  // Position unavailable, overlapping, or an old untyped damage message all receive full damage.
  manager.applyClientMobDamage({ ...hit, attackerId: 'missing' }, player);
  assert.equal(mob.hp, 202);
  guest.targetPos.z = 0;
  manager.applyClientMobDamage(hit, player);
  assert.equal(mob.hp, 150);
  guest.targetPos.z = 3;
  manager.applyClientMobDamage({ mobId: mob.mobId, attackerId: 'guest', damage: 20 }, player);
  assert.equal(mob.hp, 130);

  next.isHost = false;
  next.applyMobsSync(manager.serializeMobs());
  mob.rotation.y = Math.PI;
  next.applyMobsSync(manager.serializeMobs());
  assert.equal(next.mobs[0].rotation.y, 0);
  guest.targetPos.z = -3;
  next.isHost = true;
  next.applyClientMobDamage(hit, player);
  assert.equal(next.mobs[0].hp, 88);
});

test('the shield reduces only the weapon hit, leaving knockback, burn and other damage intact', async (t) => {
  const MobManager = await loadMobManager(t);
  const { manager, player, scene } = createWeaponFixture(MobManager);
  const king = manager.spawnMobAtPosition('castleKing', new Vector3(0, 5.5, 0));
  const stats = { ...WEAPON_TIERS[3], weaponTier: 3 };
  assert.equal(swingAt(manager, player, scene, king, new Vector3(0, 7.25, 3), stats), 42);
  assert.ok(Math.abs(king.knockbackVel.z + stats.knockback * 0.2) < 1e-9);
  assert.ok(king.vy > 0);
  assert.equal(king.weaponBurn.remaining, 4);
  manager.update(1, player, night);
  assert.equal(king.hp, 313);

  manager.attackWithFist(king, player, { ownerKey: 'HYF', claimId: 'claim' });
  assert.equal(king.hp, 310);
  manager.attackWithCompanion(king, { id: 'companion', position: player.position }, player);
  assert.equal(king.hp, 295);
  const center = king.position.clone().add(new Vector3(0, king.height * 0.5, 0));
  manager.applyExplosionDamage(center, 3.5, 30, player);
  assert.equal(king.hp, 265);
  king.weaponBurn = null;
  king.position.set(0, 5.5, 0);
  manager.update(0.5, player, { isNight: false, dayCount: 1 });
  assert.equal(king.hp, 259);
});
