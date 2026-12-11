import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Scene, Texture, TextureLoader, Vector3 } from 'three';
import { FIST_DAMAGE } from '../scripts/fistRules.js';
import { FIST_BLOCK_ID } from '../scripts/inventoryModel.js';

const originalLoad = TextureLoader.prototype.load;
TextureLoader.prototype.load = () => new Texture();
let FistBlocks;
try {
  ({ FistBlocks } = await import('../scripts/fistBlocks.js'));
} finally {
  TextureLoader.prototype.load = originalLoad;
}

const player = { position: new Vector3(0, 4, 3) };
const makeWorld = (cells) => ({ getTerrainBlockId: (...cell) => cells.get(cell.join(',')) ?? 0 });
const makeMob = (mobId, x, z) => ({ mobId, position: new Vector3(x, 3, z), hp: 30, height: 2 });

test('aimed fists show one relevant state within six blocks and do not show through a wall', () => {
  const cells = new Map([['0,4,0', FIST_BLOCK_ID], ['2,4,0', FIST_BLOCK_ID]]);
  const mobs = { mobs: [] };
  const fists = new FistBlocks(new Scene(), makeWorld(cells), mobs);
  const camera = new PerspectiveCamera();
  camera.position.copy(player.position);
  camera.lookAt(0, 4, 0);
  const entries = new Map([['2,4,0', { x: 2, y: 4, z: 0, epoch: 'b', ownerKey: 'HB' }]]);
  let online = false;
  fists.update(0, player, entries, () => online, false);
  assert.equal(fists.getAimHint(camera), '拳头方块 · 未认主');
  camera.lookAt(2, 4, 0);
  assert.equal(fists.getAimHint(camera), '拳头方块 · 主人离线');
  online = true;
  assert.equal(fists.getAimHint(camera), '拳头方块 · 附近没有可攻击的怪物');
  mobs.mobs.push(makeMob('zombie', 2, -2));
  assert.equal(fists.getAimHint(camera), null);

  cells.set('2,4,-1', 3);
  assert.equal(fists.getAimHint(camera), '拳头方块 · 附近没有可攻击的怪物');
  cells.set('0,4,2', 3);
  camera.lookAt(0, 4, 0);
  assert.equal(fists.getAimHint(camera), null);
  cells.delete('0,4,2');
  camera.position.z = 6;
  assert.equal(fists.getAimHint(camera), '拳头方块 · 未认主');
  camera.position.z = 6.2;
  assert.equal(fists.getAimHint(camera), null);
});

test('real hits animate neighboring fists independently on the host and a receiving client', () => {
  const cells = new Map([['0,4,0', FIST_BLOCK_ID], ['4,4,0', FIST_BLOCK_ID]]);
  const world = makeWorld(cells);
  const hostScene = new Scene();
  const guestScene = new Scene();
  const mobs = [makeMob('left', 0, 2), makeMob('right', 4, 2)];
  let hostParticles = 0;
  let guestParticles = 0;
  let accepted = false;
  const entries = new Map([
    ['0,4,0', { x: 0, y: 4, z: 0, epoch: 'a', ownerKey: 'HYF' }],
    ['4,4,0', { x: 4, y: 4, z: 0, epoch: 'b', ownerKey: 'HB' }]
  ]);
  const host = new FistBlocks(hostScene, world, {
    mobs,
    spawnParticles() { hostParticles++; },
    attackWithFist(target) { if (accepted) target.hp -= FIST_DAMAGE; }
  });
  const guest = new FistBlocks(guestScene, world, {
    mobs,
    spawnParticles() { guestParticles++; }
  });
  const hostTick = (dt) => host.update(dt, player, entries, () => true, true, (_key, block, target) =>
    guest.showPunch(block, target));
  const guestTick = (dt) => guest.update(dt, player, entries, () => true, false);
  const punchMeshes = (scene) => scene.children.filter((object) => object.name === 'FistPunch');

  hostTick(0);
  assert.deepEqual(mobs.map((mob) => mob.hp), [30, 30]);
  assert.equal(punchMeshes(hostScene).length, 0);
  assert.equal(punchMeshes(guestScene).length, 0);

  accepted = true;
  hostTick(0.5);
  hostTick(0.1);
  guestTick(0.1);
  assert.deepEqual(mobs.map((mob) => mob.hp), [27, 27]);
  for (const scene of [hostScene, guestScene]) {
    const punches = punchMeshes(scene);
    assert.equal(punches.length, 2);
    assert.deepEqual(punches.map((mesh) => mesh.position.x), [0, 4]);
    assert.ok(punches.every((mesh) => mesh.position.z > 0.5));
  }
  assert.equal(hostParticles, 6);
  assert.equal(guestParticles, 6);

  hostTick(0.1);
  guestTick(0.1);
  assert.equal(punchMeshes(hostScene).length, 0);
  assert.equal(punchMeshes(guestScene).length, 0);
  assert.deepEqual(mobs.map((mob) => mob.hp), [27, 27]);
});
