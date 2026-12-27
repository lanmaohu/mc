import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { after, before, test } from 'node:test';
import { Matrix4, Texture, TextureLoader } from 'three';
import { createServer } from 'vite';
import { BEDROCK_ID, BEDROCK_Y } from '../scripts/worldBounds.js';
import { createCombatTerrainReader, naturalBlockId } from '../scripts/server/combatTerrain.js';

let vite, World;
const oldDocument = globalThis.document;
before(async () => {
  vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: { server: new EventEmitter() }, watch: null }
  });
  const load = TextureLoader.prototype.load;
  TextureLoader.prototype.load = () => new Texture();
  try {
    ({ World } = await vite.ssrLoadModule('/scripts/world.js'));
  } finally {
    TextureLoader.prototype.load = load;
  }
  globalThis.document = { addEventListener() {} };
});
after(async () => {
  if (oldDocument === undefined) delete globalThis.document;
  else globalThis.document = oldDocument;
  await vite?.close();
});

test('river floor sand and three more layers are mineable and the exposed bedrock survives a reload', () => {
  const world = new World();
  world.asyncLoading = false;
  world.params.terrain.offset = 3;
  world.params.terrain.magnitude = 0;
  world.generateChunk(-1, 0);
  const x = -7, z = 5;
  const at = y => world.getTerrainBlockId(x, y, z);
  assert.equal(BEDROCK_Y, -4);
  for (let y = 3; y > BEDROCK_Y; y--) {
    assert.equal(at(y), y >= 0 ? 8 : 3);
    assert.notEqual(world.getBlock(x, y, z).instanceId, null);
    world.removeBlock(x, y, z);
    assert.equal(at(y), 0);
  }
  assert.equal(at(-4), BEDROCK_ID);
  assert.notEqual(world.getBlock(x, -4, z).instanceId, null);
  assert.equal(world.canEditTerrain(x, -4, z), false);
  world.removeBlock(x, -4, z, false);
  world.addBlock(x, -4, z, 8, false);
  assert.equal(at(-4), BEDROCK_ID);
  assert.equal(at(-5), null);
  world.addBlock(x, -3, z, 15);
  world.disposeChunks();
  assert.equal(at(-3), 15);
  assert.equal(at(-2), 0);
  assert.equal(at(-4), BEDROCK_ID);
  world.generateChunk(-1, 0);
  assert.deepEqual([-4, -3, -2, -1, 0, 1, 2, 3].map(at), [BEDROCK_ID, 15, 0, 0, 0, 0, 0, 0]);
  world.disposeChunks();
});

test('server shots travel through excavations and stop at unedited stone and bedrock', () => {
  const changes = new Map();
  const solid = createCombatTerrainReader(() => changes);
  for (const y of [0, -1, -2, -3]) {
    assert.equal(solid(-32, y, 10), true);
    if (y < 0) assert.equal(naturalBlockId(-32, y, 10), 3);
    changes.set(`-32,${y},10`, { blockId: 0 });
    assert.equal(solid(-32, y, 10), false);
  }
  assert.equal(naturalBlockId(-32, -4, 10), BEDROCK_ID);
  assert.equal(solid(-32, -4, 10), true);
});

test('legacy door panels at a chunk edge agree on one frame, remain aligned and clear after removal', () => {
  const world = new World();
  world.asyncLoading = false;
  const x = 31, z = 5;
  world.addBlock(32, 23, z, 3, false);
  world.addBlock(x, 24, z - 1, 3, false);
  world.addBlock(x, 24, z + 1, 3, false);
  for (const y of [23, 24]) world.addBlock(x, y, z, 17, false);
  world.generateChunk(0, 0);
  const chunk = world.getChunk(0, 0);
  const check = open => {
    const poses = [23, 24].map(y => {
      const cell = world.getBlock(x, y, z);
      const mesh = chunk.children.find(child => child.name === cell.doorMesh);
      const matrix = new Matrix4();
      mesh.getMatrixAt(cell.instanceId, matrix);
      assert.equal(matrix.elements[13], y);
      matrix.elements[13] = 0;
      return matrix.elements;
    });
    assert.deepEqual(poses[0], poses[1]);
    assert.ok(Math.abs(poses[0][12] - (open ? x : x - 0.4)) < 0.001);
    assert.ok(Math.abs(poses[0][14] - (open ? z - 0.4 : z)) < 0.001);
  };
  check(false);
  for (const id of [18, 17, 18]) {
    for (const y of [23, 24]) world.addBlock(x, y, z, id, false, { doorAxis: 'z', doorBase: 23 });
    check(id === 18);
  }
  for (const y of [23, 24]) world.removeBlock(x, y, z, false);
  for (const mesh of chunk.children.filter(m => /^(17|18)(:upper)?$/.test(m.name))) assert.equal(mesh.count, 0);
  world.disposeChunks();
});

test('view streaming keeps building between moves, discards abandoned chunks and handles negative boundaries',()=>{
  const world=new World();
  world.drawDistance=1;
  world.maxChunksPerFrame=1;
  const player={position:{x:.1,y:10,z:5}};
  let scans=0;
  const visible=world.getVisibleChunks.bind(world);
  world.getVisibleChunks=p=>{scans++;return visible(p)};
  world.update(player);
  const near=world.getChunk(0,0);
  const stale=world.getChunk(1,1);
  assert.equal(world.children.length,9);
  assert.ok(near.loaded);
  assert.equal(world.getChunk(.5,.5),undefined,'a fractional index must not alias another column');
  player.position.x=1.75;
  world.update(player);
  assert.equal(scans,1);
  assert.equal(world.children.filter(c=>c.loaded).length,2);
  player.position.x=-.01;
  world.update(player);
  assert.equal(scans,2);
  assert.equal(world.getChunk(0,0),near);
  assert.ok(!world.getChunk(1,1) && !stale.parent);
  assert.equal(world.children.length,9);
  assert.equal(world.getChunk(-1,0).position.x,-32);
  world.drawDistance=0;
  world.update(player);
  assert.equal(world.children.length,1);
  assert.ok(!world.getChunk(0,0));
  assert.equal(world.getBlock(-1,0,5).id,world.getChunk(-1,0).getBlock(31,0,5).id);
  const old=world.getChunk(-1,0);
  world.applyStructureEdits([{x:-1,y:-3,z:5,id:0}]);
  world.update(player);
  assert.notEqual(world.getChunk(-1,0),old);
  assert.equal(world.getBlock(-1,-3,5).id,0);
  world.disposeChunks();
  assert.equal(world.children.length,0);
  assert.ok(!world.getChunk(-1,0));
  world.update(player);
  assert.equal(world.getBlock(-1,-3,5).id,0);
  world.disposeChunks();
});
