import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { Scene, Texture, TextureLoader, Vector3 } from 'three';
import { createServer as createViteServer } from 'vite';

async function loadMobManager(t) {
  const vite = await createViteServer({
    configFile: false,
    server: { middlewareMode: true, hmr: { server: new EventEmitter() }, watch: null }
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
