import assert from 'node:assert/strict';
import test from 'node:test';
import { FIST_DAMAGE, FIST_INTERVAL, fistAim, selectFistTarget } from '../scripts/fistRules.js';

const solid = (id) => id !== 0;

test('the first solid voxel limits fist claim reach and blocks an aimed swing', () => {
  const cells = new Map([['0,4,4', 20]]);
  const world = { getTerrainBlockId: (...cell) => cells.get(cell.join(',')) ?? 0 };
  const pose = { x: 0, y: 4, z: 0, yaw: 0, pitch: 0 };
  assert.equal(fistAim(world, pose, 3.49, solid), null);
  assert.deepEqual(fistAim(world, pose, 4.5, solid), { x: 0, y: 4, z: 4, id: 20 });
  cells.set('0,4,2', 3);
  assert.equal(fistAim(world, pose, 4.5, solid).id, 3);
});

test('the fist selects the closest living visible monster within reach', () => {
  const cells = new Map([['0,4,0', 20], ['0,4,1', 3]]);
  const world = { getTerrainBlockId: (...cell) => cells.get(cell.join(',')) ?? 0 };
  const mob = (mobId, x, z, hp = 30) => ({ mobId, position: {x, y: 3, z}, height: 2, hp });
  const blocked = mob('blocked', 0, 2);
  const far = mob('far', 5, 0);
  const dead = mob('dead', 1, 0, 0);
  const visible = mob('visible', 3, 0);
  const origin = {x: 0, y: 4, z: 0};
  assert.equal(selectFistTarget(world, origin, [blocked, far, dead, visible], solid), visible);
  cells.delete('0,4,1');
  assert.equal(selectFistTarget(world, origin, [visible, blocked], solid), blocked);
  assert.equal(FIST_DAMAGE, 3);
  assert.equal(FIST_INTERVAL, 0.5);
});

test('fist cooldown stays with the placement across a transfer and stops for an offline owner', async () => {
  const { Scene, Texture, TextureLoader, Vector3 } = await import('three');
  const load = TextureLoader.prototype.load;
  TextureLoader.prototype.load = () => new Texture();
  let FistBlocks;
  try {
    ({ FistBlocks } = await import('../scripts/fistBlocks.js'));
  } finally {
    TextureLoader.prototype.load = load;
  }
  const world = { getTerrainBlockId: (x, y, z) => x === 0 && y === 4 && z === 0 ? 20 : 0 };
  const mob = { mobId: 'warden', position: new Vector3(2, 3, 0), height: 2, hp: 30 };
  const hits = [];
  const mobs = {
    mobs: [mob],
    animals: new Map([['animal', { position: new Vector3(1, 4, 0) }]]),
    spawnParticles() {},
    attackWithFist(target, _player, source) {
      target.hp -= FIST_DAMAGE;
      hits.push({ hp: target.hp, owner: source.ownerKey });
    }
  };
  const scene = new Scene();
  const fists = new FistBlocks(scene, world, mobs);
  const player = { position: new Vector3(0, 4, 1) };
  const entries = new Map([['0,4,0', { x:0, y:4, z:0, epoch:'a', ownerKey:'HYF' }]]);
  const tick = (dt, online = true, simulate = true) =>
    fists.update(dt, player, entries, () => online, simulate, () => {});

  tick(0);
  entries.get('0,4,0').ownerKey = 'HB';
  assert.equal(scene.getObjectByName('FistOwner:HYF').position.y, 4.37);
  tick(0.49);
  assert.equal(mob.hp, 27);
  tick(0.01);
  tick(1, false);
  tick(0, true, false);
  assert.equal(mob.hp, 24);
  tick(0);
  tick(0.5);
  assert.deepEqual(hits, [{ hp:27, owner:'HYF' }, { hp:24, owner:'HB' },
    { hp:21, owner:'HB' }, { hp:18, owner:'HB' }]);
});
