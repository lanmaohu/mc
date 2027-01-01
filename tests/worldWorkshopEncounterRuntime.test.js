import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Scene, TextureLoader, Texture, Vector3 } from 'three';
import { createServer } from 'vite';
import { createSoloEncounters } from '../scripts/worldWorkshop/soloEncounters.js';

let MobManager, WeatherController, vite;
const document = globalThis.document;

before(async () => {
  vite = await createServer({ configFile: false,
    server: { host: '127.0.0.1', middlewareMode: true, hmr: { server: new EventEmitter() }, watch: null } });
  const load = TextureLoader.prototype.load;
  TextureLoader.prototype.load = () => new Texture();
  try {
    ({ MobManager } = await vite.ssrLoadModule('/scripts/mobs/mobManager.js'));
    ({ WeatherController } = await vite.ssrLoadModule('/scripts/weatherController.js'));
  } finally {
    TextureLoader.prototype.load = load;
  }
  globalThis.document = {
    createElement: () => ({ getContext: () => ({ clearRect() {}, fillRect() {}, strokeRect() {}, fillText() {} }) })
  };
});

after(async () => {
  if (document === undefined) delete globalThis.document;
  else globalThis.document = document;
  await vite?.close();
});

const world = {
  chunkSize: { height: 32 }, params: { terrain: { waterOffset: 4 } },
  getTerrainBlockId: (_, y) => y <= 5 ? 3 : 0,
  worldToChunkCoords: () => ({ chunk: { x: 0, z: 0 }, block: { x: 0, z: 0 } }),
  getChunk: () => null
};
const dayNight = { isNight: true, dayCount: 1 };
const owner = () => ({ position: new Vector3(160, 7.25, 160), radius: 0.5, height: 1.75 });
const single = { kind: 'spawn', amount: 1, mob: 'boneArcher' };
const storm = { kind: 'weather', phase: 'storm', duration: 20 };
const context = { runId: 'r1' };

function fixture() {
  const manager = new MobManager(new Scene(), world);
  manager.spawnTimer = Infinity;
  const player = owner();
  const weather = new WeatherController(world, player);
  let time = 0;
  const e = createSoloEncounters({ mobManager: manager, player, weather, dayNight,
    now: () => time, random: () => 0.5 });
  return { manager, player, weather, e, advance: ms => { time += ms; e.tick(); } };
}

test('solo workshop kills report the correct attacker once without score, default healing or loot', () => {
  const { manager, player, e } = fixture();
  const events = [];
  manager.onHostMobKilled = (mob, name, attackerId) => events.push([mob.workshopSource, name, attackerId]);
  manager.onMobKilled = () => assert.fail('ordinary reward');
  manager.onHostAssistHit = () => assert.fail('assist');
  player.heal = () => assert.fail('default heal');
  assert.ok(e.apply(single, context).ok);
  const mob = manager.mobs[0];
  assert.equal(mob.workshopSource, 'workshop');
  const attacker = { id: 'killer', name: 'test' };
  assert.ok(manager.attackWithCompanion(mob, attacker, player, 500));
  assert.equal(manager.attackWithCompanion(mob, attacker, player, 500), false);
  assert.deepEqual(events, [['workshop', 'test', 'killer']]);
  assert.equal(manager.score, 0);
  assert.equal(manager.kills, 0);
  e.tick();
  assert.equal(e.state().mobs, 0);
  assert.equal(manager.mobs.length, 0);
  assert.deepEqual(manager.applyPlannedExplosion({}, [{ id: mob.mobId }], player), [mob.mobId]);
});

test('host handoff preserves natural, manual and summoned identities; stale snapshots never resurrect stopped mobs', () => {
  const { manager, player } = fixture();
  const guest = new MobManager(new Scene(), world);
  guest.isHost = false;
  const natural = manager.spawnRandomMobNearPlayer(player);
  const manual = manager.spawnMobAtPosition('patrolZombie', new Vector3(180, 5.5, 180));
  assert.equal(natural.workshopSource, 'natural');
  assert.equal(manual.workshopSource, 'other');
  const msg = { revision: 1, zones: [], mobs: [{ id: 'ww_test', typeKey: 'patrolZombie', x: 149, y: 5.5, z: 160 }] };
  for (const peer of [manager, guest]) {
    peer.syncWorkshop(msg);
    peer.syncWorkshop(msg);
  }
  const snapshot = manager.serializeMobs();
  guest.applyMobsSync(snapshot);
  assert.equal(guest.mobs.length, 3);
  guest.isHost = true;
  assert.equal(guest.mobs.find(m => m.mobId === natural.mobId).workshopSource, 'natural');
  assert.equal(guest.mobs.find(m => m.mobId === manual.mobId).workshopSource, 'other');
  assert.equal(guest.mobs.find(m => m.mobId === 'ww_test').workshopSource, 'workshop');
  guest.syncWorkshop({ revision: 2, zones: [], mobs: [] });
  guest.syncWorkshop(msg);
  guest.isHost = false;
  guest.applyMobsSync(snapshot);
  assert.equal(guest.mobs.length, 2);
  assert.equal(guest.mobs.some(m => m.mobId === 'ww_test'), false);
  guest.syncWorkshop({...msg,revision:3});
  guest.clearWorkshopMobs();
  assert.equal(guest.mobs.length,2);
  guest.syncWorkshop(msg);
  assert.equal(guest.mobs.length,3);
});

test('arrows carry their source, cannot cross a protected area, and stop removes only workshop projectiles', () => {
  const { manager, player } = fixture();
  const mob = { id: 'ww_arrow', typeKey: 'boneArcher', x: 149, y: 5.5, z: 160 };
  const wall = { minX: 152, maxX: 154, minZ: 155, maxZ: 165 };
  manager.syncWorkshop({ revision: 1, zones: [wall], mobs: [mob] });
  const arrow = {
    origin: new Vector3(149, 7, 160), direction: new Vector3(1, 0, 0),
    speed: 120, damage: 10, knockbackForce: 2, ownerName: '弓手'
  };
  const sent = [];
  manager.onHostSpawnProjectile = data => sent.push(data);
  const hits = [];
  manager.onMonsterHit = (...args) => hits.push(args.at(-1));
  const shoot = () => manager.spawnProjectile({ ...arrow, workshopMobId: mob.id });
  shoot();
  assert.equal(sent[0].workshopMobId, mob.id);
  manager.update(0.1, player, dayNight);
  assert.equal(manager.projectiles.length, 0);
  assert.equal(hits.length, 0);
  manager.syncWorkshop({ revision: 2, zones: [], mobs: [mob] });
  shoot();
  manager.update(0.1, player, dayNight);
  assert.deepEqual(hits, [{ workshopMobId: mob.id }]);
  shoot();
  manager.spawnProjectile(arrow);
  manager.syncWorkshop({ revision: 3, zones: [], mobs: [] });
  shoot();
  assert.equal(manager.projectiles.length, 1);
  assert.equal(manager.projectiles[0].hitMeta, undefined);
});

test('protected players are not chased or hit and knockback cannot push a mob inside', () => {
  const { manager, player } = fixture();
  const mob = { id: 'ww_melee', typeKey: 'patrolZombie', x: 159, y: 5.5, z: 160 };
  const zone = { minX: 160, maxX: 165, minZ: 155, maxZ: 165 };
  manager.syncWorkshop({ revision: 1, zones: [zone], mobs: [mob] });
  manager.onMonsterHit = () => assert.fail('damage in protected area');
  const actor = manager.mobs[0];
  actor.knockbackVel.set(12, 0, 0);
  for (let i = 0; i < 60; i++) manager.update(1 / 60, player, dayNight);
  assert.ok(actor.position.x < 159.5);
  assert.notEqual(actor.state, 'chase');
});

test('solo expiry clears projectiles and weather, room revisions discard queued strikes and replayed impacts', () => {
  const { manager, weather, e, advance } = fixture();
  assert.ok(e.apply(single, context).ok);
  assert.ok(e.apply(storm, context).ok);
  assert.ok(weather.update(2, true).warning);
  advance(20_000);
  assert.equal(weather.phase, 'clear');
  assert.equal(weather.update(0, true).warning, null);
  assert.equal(manager.mobs.length, 1);
  advance(25_000);
  assert.equal(manager.mobs.length, 0);
  const impact = { id: 1, x: 160, z: 160 };
  weather.useRoom({ phase: 'storm', warning: { ...impact, impactInMs: 3000 }, weatherRevision: 1 });
  weather.queueRoomImpact(impact);
  weather.syncRoom({ phase: 'clear', warning: null });
  weather.queueRoomImpact(impact);
  assert.equal(weather.update(0, true).impact, null);
  assert.equal(weather.startWorkshop(storm, 'local'), false);
});
